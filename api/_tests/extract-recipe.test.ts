import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const getUser = vi.fn();
const setDoc = vi.fn();
const generateContent = vi.fn();
const getGenerativeModel = vi.fn();
const recognize = vi.fn();

vi.mock('../_utils/auth.js', () => ({ getUser: (req: VercelRequest) => getUser(req) }));
vi.mock('../_utils/crypto.js', () => ({ decryptSecret: () => 'plain-key' }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: (name: string) => ({
      doc: (id: string) =>
        name === 'analytics'
          ? { set: (data: unknown, opts: unknown) => setDoc(id, data, opts) }
          : { collection: () => ({ doc: () => ({ get: async () => ({ data: () => ({ geminiApiKeyEncrypted: { c: 1 } }) }) }) }) },
    }),
  }),
  FieldValue: { increment: (n: number) => ({ inc: n }), serverTimestamp: () => 'TS' },
}));
vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel(params: unknown, opts: unknown) {
      getGenerativeModel(params, opts);
      return { generateContent };
    }
  },
}));
vi.mock('../_utils/ocr.js', () => ({
  getOcrEngine: () => ({ recognize }),
  preprocessForOcr: async (b: Buffer) => b,
  assessOcrQuality: () => ({ ok: true, reason: 'ok' }),
}));

const safeFetchText = vi.fn();
vi.mock('../_utils/safeFetch.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../_utils/safeFetch')>()),
  safeFetchText: (...args: unknown[]) => safeFetchText(...args),
}));

import handler, { OCR_RESERVE_MS, OCR_START_MIN_MS, PRIMARY_CALL_TIMEOUT_MS, REQUEST_BUDGET_MS, TOO_MANY_PAGES_MESSAGE } from '../extract-recipe';
import { UnsafeUrlError } from '../_utils/safeFetch';
import { BAD_URL_MESSAGE, BLOCKED_SITE_MESSAGE } from '../_utils/fetchErrors';

function makeRes() {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

const geminiText = (text: string) => ({ response: { text: () => text } });
const RECIPE_JSON = JSON.stringify({ title: 'Soup', servings: 2, ingredientSections: [], steps: ['Boil'] });

function call(extra: Record<string, unknown> = {}) {
  const res = makeRes();
  const req = {
    method: 'POST',
    headers: { authorization: 'Bearer good' },
    body: { base64: 'aGVsbG8=', mediaType: 'image/jpeg', ...extra },
  } as unknown as VercelRequest;
  return handler(req, res as unknown as VercelResponse).then(() => res);
}

// Log lines are JSON (api/_utils/log.ts); the timing line is the `msg` of one.
const msgOf = (line: unknown): string => {
  try {
    return String((JSON.parse(String(line)) as { msg?: unknown }).msg ?? '');
  } catch {
    return '';
  }
};
const timingLines = (spy: ReturnType<typeof vi.spyOn>) =>
  spy.mock.calls.map((c: unknown[]) => msgOf(c[0])).filter((l: string) => l.startsWith('extract-recipe: timing'));

describe('extract-recipe photo path', () => {
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    getUser.mockReset().mockResolvedValue({ uid: 'secret-uid-1', email: '', name: 'x' });
    setDoc.mockReset().mockResolvedValue(undefined);
    generateContent.mockReset();
    getGenerativeModel.mockReset();
    recognize.mockReset();
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('vision success logs one timing line and increments one duration bucket', async () => {
    generateContent.mockResolvedValue(geminiText(RECIPE_JSON));
    const res = await call();

    expect(res.status).toHaveBeenCalledWith(200);
    const lines = timingLines(log);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/method=gemini-vision total=\d+ms auth=\d+ms profile=\d+ms vision=\d+ms visionModel=gemini-3\.1-flash-lite visionAttempts=1 analytics=\d+ms$/);
    expect(lines[0]).not.toContain('secret-uid-1');
    expect(lines[0]).not.toContain('plain-key');

    const [, lifetime] = setDoc.mock.calls[0];
    expect(lifetime.durations).toEqual({ 'gemini-vision': { lt5s: { inc: 1 } } });
    expect(lifetime.ocrCold).toBeUndefined();
    expect(setDoc).toHaveBeenCalledTimes(2); // lifetime + daily, no extra round trip
  });

  it('vision RECITATION goes to ocr+local with no second Gemini call (ADR 0010)', async () => {
    generateContent.mockRejectedValue(new Error('Candidate was blocked due to RECITATION'));
    recognize.mockResolvedValue({ text: 'Soup\nIngredients\n1 onion\nMethod\n1. Boil', confidence: 90, columnsReflowed: false, coldWorker: true });
    const res = await call();

    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].extractionMethod).toBe('ocr+local');
    const lines = timingLines(log);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/method=ocr\+local .* ocr=\d+ms ocrWorker=cold ocrPages=cold:\d+ms local=\d+ms/);
    const [, lifetime] = setDoc.mock.calls[0];
    expect(lifetime.ocrCold).toEqual({ inc: 1 });
    expect(lifetime.fallbackReasons).toEqual({ 'vision-recitation': { inc: 1 } });
  });

  it('still returns the recipe when the analytics write fails', async () => {
    generateContent.mockResolvedValue(geminiText(RECIPE_JSON));
    setDoc.mockRejectedValue(new Error('firestore down'));
    const res = await call();

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].title).toBe('Soup');
    expect(timingLines(log)).toHaveLength(1);
  });
});

// Errors as @google/generative-ai throws them.
const overloaded = () =>
  new Error('[GoogleGenerativeAI Error]: Error fetching from https://x: [503 Service Unavailable] This model is currently experiencing high demand.');
const timedOut = () =>
  Object.assign(new Error('Request aborted when fetching https://x: This operation was aborted'), { name: 'GoogleGenerativeAIAbortError' });
const BUSY = 'Gemini is experiencing high demand right now. Please try again in a moment.';
const modelsCalled = () => getGenerativeModel.mock.calls.map((c) => (c[0] as { model: string }).model);
const timeoutsUsed = () => getGenerativeModel.mock.calls.map((c) => (c[1] as { timeout: number }).timeout);

describe('extract-recipe time budget (#275)', () => {
  let clock: number;
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    getUser.mockReset().mockResolvedValue({ uid: 'u1', email: '', name: 'x' });
    setDoc.mockReset().mockResolvedValue(undefined);
    generateContent.mockReset();
    getGenerativeModel.mockReset();
    recognize.mockReset();
    clock = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('a hung primary goes straight to the fallback, which gets the rest of the budget less the OCR reserve', async () => {
    generateContent
      .mockImplementationOnce(async () => { clock += PRIMARY_CALL_TIMEOUT_MS; throw timedOut(); })
      .mockImplementationOnce(async () => { clock += 26_000; return geminiText(RECIPE_JSON); });
    const res = await call();

    expect(res.status).toHaveBeenCalledWith(200);
    expect(modelsCalled()).toEqual(['gemini-3.1-flash-lite', 'gemini-3.5-flash']);
    expect(timeoutsUsed()).toEqual([PRIMARY_CALL_TIMEOUT_MS, REQUEST_BUDGET_MS - OCR_RESERVE_MS - PRIMARY_CALL_TIMEOUT_MS]);
    expect(timingLines(log)[0]).toContain('visionModel=gemini-3.5-flash visionAttempts=2');
  });

  it('retries an overloaded primary once, then uses the fallback', async () => {
    generateContent
      .mockRejectedValueOnce(overloaded())
      .mockRejectedValueOnce(overloaded())
      .mockResolvedValueOnce(geminiText(RECIPE_JSON));
    const res = await call();

    expect(res.status).toHaveBeenCalledWith(200);
    expect(generateContent).toHaveBeenCalledTimes(3);
    expect(modelsCalled()).toEqual(['gemini-3.1-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash']);
  });

  it('never lets a call run past the budget', async () => {
    generateContent
      .mockImplementationOnce(async () => { clock += 8_000; throw overloaded(); })
      .mockImplementationOnce(async () => { clock += 10_000; throw overloaded(); })
      .mockResolvedValueOnce(geminiText(RECIPE_JSON));
    await call();

    // 18 s used of the 50 s budget, 15 s held back for OCR: the fallback may only take the 17 s left.
    expect(timeoutsUsed()).toEqual([PRIMARY_CALL_TIMEOUT_MS, PRIMARY_CALL_TIMEOUT_MS, 17_000]);
  });

  it('stops with "busy, try again" when the deadline is reached, without starting OCR', async () => {
    generateContent
      .mockImplementationOnce(async () => { clock += 20_000; throw overloaded(); })
      .mockImplementationOnce(async () => { clock += 22_000; throw overloaded(); });
    const res = await call();

    expect(generateContent).toHaveBeenCalledTimes(2); // 42 s used: no time for the fallback or OCR
    expect(recognize).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({ error: BUSY });
    const [, lifetime] = setDoc.mock.calls[0];
    expect(lifetime.fallbackReasons).toEqual({ 'vision-deadline': { inc: 1 }, 'ocr-deadline': { inc: 1 } });
    expect(timingLines(log)[0]).toContain('method=failed');
  });

  it('a quota error with no time left for the fallback keeps the quota message', async () => {
    generateContent.mockImplementationOnce(async () => { clock += 41_000; throw Object.assign(new Error('429 Too Many Requests'), { status: 429 }); });
    recognize.mockRejectedValue(new Error('tesseract crashed'));
    const res = await call();

    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(recognize).not.toHaveBeenCalled(); // deadline before OCR
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.json.mock.calls[0][0].error).toMatch(/rate limit/);
    const [, lifetime] = setDoc.mock.calls[0];
    expect(lifetime.fallbackReasons).toEqual({ 'vision-rate-limit': { inc: 1 }, 'ocr-deadline': { inc: 1 } });
  });

  it('an abort while reading the response body counts as a timeout', async () => {
    generateContent
      .mockRejectedValueOnce(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }))
      .mockResolvedValueOnce(geminiText(RECIPE_JSON));
    const res = await call();

    expect(res.status).toHaveBeenCalledWith(200);
    expect(modelsCalled()).toEqual(['gemini-3.1-flash-lite', 'gemini-3.5-flash']); // fallback, not a 502
  });

  it('a timed-out fallback with OCR unreadable says Gemini is busy', async () => {
    generateContent.mockImplementation(async () => { clock += 5_000; throw timedOut(); });
    recognize.mockRejectedValue(new Error('tesseract crashed'));
    const res = await call();

    expect(generateContent).toHaveBeenCalledTimes(2); // primary once, then fallback
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({ error: BUSY });
  });
  // Production, 2026-12-11: the primary hung, then the fallback took the rest
  // of the budget, so OCR never ran and the user was told Gemini was busy.
  it('RECITATION from a slow fallback still reaches OCR + the local parser (#296)', async () => {
    generateContent
      .mockImplementationOnce(async () => { clock += PRIMARY_CALL_TIMEOUT_MS; throw timedOut(); })
      .mockImplementationOnce(async () => {
        clock += timeoutsUsed()[1]; // blocked right at its cap
        throw new Error('Candidate was blocked due to RECITATION');
      });
    recognize.mockResolvedValue({ text: 'Soup\nIngredients\n1 onion\nMethod\n1. Boil', rawText: '', confidence: 90, columnsReflowed: false });
    const res = await call();

    expect(generateContent).toHaveBeenCalledTimes(2); // no OCR + Gemini after RECITATION
    expect(recognize).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].extractionMethod).toBe('ocr+local');
  });

  it('a fallback that hangs to its cap leaves time for OCR, not "busy" (#296)', async () => {
    generateContent
      .mockImplementationOnce(async () => { clock += PRIMARY_CALL_TIMEOUT_MS; throw timedOut(); })
      // The abort fires a little after the cap, as it does in production
      // (18:12 and 18:14 UTC on 2026-12-11 had 14.5 s left, not 15 s).
      .mockImplementationOnce(async () => { clock += timeoutsUsed()[1] + 500; throw timedOut(); });
    recognize.mockResolvedValue({ text: 'Soup\nIngredients\n1 onion\nMethod\n1. Boil', rawText: '', confidence: 90, columnsReflowed: false });
    const res = await call();

    expect(recognize).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalledWith(503);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(['ocr+local', 'ocr+gemini']).toContain(res.json.mock.calls[0][0].extractionMethod);
  });

  it('starts OCR with less than the reserve left, down to OCR_START_MIN_MS', async () => {
    generateContent.mockImplementationOnce(async () => { clock += REQUEST_BUDGET_MS - OCR_START_MIN_MS; throw new Error('Candidate was blocked due to RECITATION'); });
    recognize.mockResolvedValue({ text: 'Soup\nIngredients\n1 onion\nMethod\n1. Boil', rawText: '', confidence: 90, columnsReflowed: false });
    const res = await call();

    expect(recognize).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('out of time before OCR after RECITATION gives the copyright message, not "try again" (#296)', async () => {
    generateContent.mockImplementationOnce(async () => { clock += 41_000; throw new Error('Candidate was blocked due to RECITATION'); });
    const res = await call();

    expect(recognize).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(422);
    expect(res.json.mock.calls[0][0].error).toMatch(/copyrighted/);
    const [, lifetime] = setDoc.mock.calls[0];
    expect(lifetime.fallbackReasons).toEqual({ 'vision-recitation': { inc: 1 }, 'ocr-deadline': { inc: 1 } });
  });

  it('the URL path keeps the whole budget for its fallback (#296)', async () => {
    safeFetchText.mockResolvedValueOnce(page('<html><body>Soup. Boil water.</body></html>'));
    generateContent
      .mockImplementationOnce(async () => { clock += PRIMARY_CALL_TIMEOUT_MS; throw timedOut(); })
      .mockResolvedValueOnce(geminiText(RECIPE_JSON));
    await callBody({ url: 'https://example.com/soup' });

    expect(timeoutsUsed()).toEqual([PRIMARY_CALL_TIMEOUT_MS, REQUEST_BUDGET_MS - PRIMARY_CALL_TIMEOUT_MS]);
  });
});

function callBody(body: Record<string, unknown>) {
  const res = makeRes();
  const req = { method: 'POST', headers: { authorization: 'Bearer good' }, body } as unknown as VercelRequest;
  return handler(req, res as unknown as VercelResponse).then(() => res);
}

const PAGES = [
  { base64: 'cGFnZTE=', mediaType: 'image/jpeg' },
  { base64: 'cGFnZTI=', mediaType: 'image/png' },
  { base64: 'cGFnZTM=', mediaType: 'image/webp' },
];
const pageText = (n: number) => `Page ${n}\nIngredients\n${n} onion\nMethod\n${n}. Boil`;
// recognize() is mocked with preprocessForOcr as identity, so it receives the page bytes.
const recognizePages = () => recognize.mockImplementation(async (buf: Buffer) => {
  const n = Number(buf.toString().replace('page', ''));
  return { text: pageText(n), rawText: pageText(n), confidence: 90, columnsReflowed: false, coldWorker: n === 1 };
});

describe('extract-recipe multi-page photos (#277)', () => {
  let clock: number;
  beforeEach(() => {
    getUser.mockReset().mockResolvedValue({ uid: 'u1', email: '', name: 'x' });
    setDoc.mockReset().mockResolvedValue(undefined);
    generateContent.mockReset();
    getGenerativeModel.mockReset();
    recognize.mockReset();
    clock = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('sends every page, in order, in one vision call and returns one recipe', async () => {
    generateContent.mockResolvedValue(geminiText(RECIPE_JSON));
    const res = await callBody({ images: PAGES });

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toMatchObject({ title: 'Soup', extractionMethod: 'gemini-vision' });
    expect(generateContent).toHaveBeenCalledTimes(1);
    const parts = generateContent.mock.calls[0][0] as unknown[];
    const inline = parts.filter((p): p is { inlineData: { mimeType: string; data: string } } => typeof p === 'object');
    expect(inline.map((p) => [p.inlineData.data, p.inlineData.mimeType])).toEqual(PAGES.map((p) => [p.base64, p.mediaType]));
    expect(parts.slice(0, 3)).toEqual(inline); // pages first, then the prompt text
    expect(parts.some((p) => typeof p === 'string' && p.includes('3 images are consecutive pages'))).toBe(true);
  });

  it('a single page gets no multi-page note', async () => {
    generateContent.mockResolvedValue(geminiText(RECIPE_JSON));
    await callBody({ images: [PAGES[0]] });
    const parts = generateContent.mock.calls[0][0] as unknown[];
    expect(parts.some((p) => typeof p === 'string' && p.includes('consecutive pages'))).toBe(false);
  });

  it.each([
    ['empty images', { images: [] }],
    ['more than 4 images', { images: [...PAGES, ...PAGES] }],
    ['a non-image mediaType', { images: [PAGES[0], { base64: 'aGVsbG8=', mediaType: 'text/html' }] }],
    ['data that is not base64', { images: [{ base64: 'not base64!', mediaType: 'image/jpeg' }] }],
  ])('returns 400 for %s, before any Gemini call or analytics write', async (_, body) => {
    const res = await callBody(body);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(generateContent).not.toHaveBeenCalled();
    expect(setDoc).not.toHaveBeenCalled();
  });

  it('still requires sign-in before validating', async () => {
    getUser.mockResolvedValue(null);
    const res = await callBody({ images: PAGES });
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('the legacy single { base64 } body still works', async () => {
    generateContent.mockResolvedValue(geminiText(RECIPE_JSON));
    const res = await callBody({ base64: 'aGVsbG8=' });
    expect(res.status).toHaveBeenCalledWith(200);
    const parts = generateContent.mock.calls[0][0] as { inlineData?: { mimeType: string; data: string } }[];
    expect(parts[0].inlineData).toEqual({ mimeType: 'image/jpeg', data: 'aGVsbG8=' });
  });

  it('RECITATION on vision makes exactly one Gemini call: every page is OCRed in order for the local parser (ADR 0010)', async () => {
    generateContent.mockRejectedValue(new Error('Candidate was blocked due to RECITATION'));
    recognizePages();
    const res = await callBody({ images: PAGES });

    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(recognize).toHaveBeenCalledTimes(3);
    expect(res.status).toHaveBeenCalledWith(200);
    const body = res.json.mock.calls[0][0] as { extractionMethod: string; ocrText: string };
    expect(body.extractionMethod).toBe('ocr+local');
    expect(body.ocrText).toBe([1, 2, 3].map(pageText).join('\n\n'));
    const [, lifetime] = setDoc.mock.calls[0];
    expect(lifetime.fallbackReasons).toEqual({ 'vision-recitation': { inc: 1 } });
    expect(lifetime.ocrCold).toEqual({ inc: 1 }); // page 1's worker state
  });

  it('a non-RECITATION vision failure allows one OCR + Gemini call on the joined text', async () => {
    generateContent
      .mockRejectedValueOnce(new Error('something broke'))
      .mockResolvedValueOnce(geminiText(RECIPE_JSON));
    recognizePages();
    const res = await callBody({ images: PAGES });

    expect(generateContent).toHaveBeenCalledTimes(2);
    const ocrPrompt = String((generateContent.mock.calls[1][0] as unknown[])[0]);
    expect(ocrPrompt).toContain([1, 2, 3].map(pageText).join('\n\n'));
    expect(res.json.mock.calls[0][0]).toMatchObject({ extractionMethod: 'ocr+gemini' });
  });

  it('records how long each page took to OCR, cold and warm, in both analytics docs (#307)', async () => {
    generateContent.mockRejectedValue(new Error('Candidate was blocked due to RECITATION'));
    recognize.mockImplementation(async (buf: Buffer) => {
      const n = Number(buf.toString().replace('page', ''));
      clock += n === 1 ? 7_000 : 2_500;
      return { text: pageText(n), rawText: pageText(n), confidence: 90, columnsReflowed: false, coldWorker: n === 1 };
    });
    await callBody({ images: PAGES });

    const expected = { cold: { '6to10s': { inc: 1 } }, warm: { '2to4s': { inc: 2 } } };
    expect(setDoc).toHaveBeenCalledTimes(2);
    for (const [, doc] of setDoc.mock.calls) expect(doc.ocrPageTimes).toEqual(expected);
    expect(timingLines(vi.mocked(console.log))[0]).toContain('ocrPages=cold:7000ms,warm:2500ms,warm:2500ms');
  });

  it('records no OCR page times when vision succeeds', async () => {
    generateContent.mockResolvedValue(geminiText(RECIPE_JSON));
    await callBody({ images: PAGES });
    expect(setDoc.mock.calls[0][1]).not.toHaveProperty('ocrPageTimes');
  });

  it('runs out of time between pages: a clear "too many pages" error, never a partial recipe', async () => {
    generateContent.mockImplementation(async () => { clock += 5_000; throw new Error('Candidate was blocked due to RECITATION'); });
    recognize.mockImplementation(async (buf: Buffer) => {
      clock += 20_000; // very slow pages
      const n = Number(buf.toString().replace('page', ''));
      return { text: pageText(n), rawText: pageText(n), confidence: 90, columnsReflowed: false };
    });
    const res = await callBody({ images: PAGES });

    expect(recognize).toHaveBeenCalledTimes(2); // 45 s used: no time to start page 3
    expect(res.status).toHaveBeenCalledWith(422);
    expect(res.json).toHaveBeenCalledWith({ error: TOO_MANY_PAGES_MESSAGE });
    const [, lifetime] = setDoc.mock.calls[0];
    expect(lifetime.counts).toEqual({ failed: { inc: 1 } });
    expect(lifetime.fallbackReasons).toEqual({ 'vision-recitation': { inc: 1 }, 'ocr-too-many-pages': { inc: 1 } });
  });

  // Production, 2026-12-11: vision used 31 s, a cold page 1 took 5 s, and page 2
  // was refused with 13.7 s left under the old 15 s gate.
  it('starts a warm later page with a few seconds left (#296 follow-up)', async () => {
    generateContent.mockImplementation(async () => { clock += 15_500; throw overloaded(); });
    recognize.mockImplementation(async (buf: Buffer) => {
      clock += 5_000;
      const n = Number(buf.toString().replace('page', ''));
      return { text: pageText(n), rawText: pageText(n), confidence: 90, columnsReflowed: false };
    });
    const res = await callBody({ images: PAGES.slice(0, 2) });

    expect(recognize).toHaveBeenCalledTimes(2); // page 2 starts with ~14 s left
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].extractionMethod).toBe('ocr+local');
    expect(res.json.mock.calls[0][0].ocrText).toBe([1, 2].map(pageText).join('\n\n'));
  });

  it('a page that runs past the budget stops the read with "too many pages" and drops the busy worker', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      generateContent.mockImplementation(async () => { clock += 5_000; throw new Error('Candidate was blocked due to RECITATION'); });
      recognize
        .mockImplementationOnce(async () => { clock += 5_000; return { text: pageText(1), rawText: pageText(1), confidence: 90, columnsReflowed: false }; })
        .mockImplementationOnce(() => { clock += 7_000; return new Promise(() => undefined); }); // page 2 never finishes
      const pending = callBody({ images: PAGES });

      await vi.advanceTimersByTimeAsync(REQUEST_BUDGET_MS - 10_000 - 1);
      const signal = recognize.mock.calls[1][1] as AbortSignal;
      expect(signal.aborted).toBe(false); // still within budget
      await vi.advanceTimersByTimeAsync(1);
      const res = await pending;

      expect(recognize).toHaveBeenCalledTimes(2);
      expect(signal.aborted).toBe(true); // the page is given up on, so its worker is freed
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith({ error: TOO_MANY_PAGES_MESSAGE });
      const [, lifetime] = setDoc.mock.calls[0];
      expect(lifetime.fallbackReasons).toEqual({ 'vision-recitation': { inc: 1 }, 'ocr-too-many-pages': { inc: 1 } });
      // A page given up on is counted apart, so the slowest pages aren't missing from the data
      expect(lifetime.ocrPageTimes).toEqual({ warm: { '4to6s': { inc: 1 } }, cutOff: { '6to10s': { inc: 1 } } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('a single page that runs past the budget after RECITATION gets the copyright message, not "too many pages" or "try again"', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      generateContent.mockImplementation(async () => { clock += 5_000; throw new Error('Candidate was blocked due to RECITATION'); });
      recognize.mockImplementationOnce(() => new Promise(() => undefined));
      const pending = callBody({ images: PAGES.slice(0, 1) });
      await vi.advanceTimersByTimeAsync(REQUEST_BUDGET_MS);
      const res = await pending;

      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json.mock.calls[0][0].error).toMatch(/copyrighted/);
      const [, lifetime] = setDoc.mock.calls[0];
      expect(lifetime.fallbackReasons).toEqual({ 'vision-recitation': { inc: 1 }, 'ocr-deadline': { inc: 1 } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('a page whose OCR crashes fails the read rather than dropping that page', async () => {
    generateContent.mockRejectedValue(new Error('Candidate was blocked due to RECITATION'));
    recognize
      .mockResolvedValueOnce({ text: pageText(1), rawText: pageText(1), confidence: 90, columnsReflowed: false })
      .mockRejectedValueOnce(new Error('tesseract crashed'));
    const res = await callBody({ images: PAGES });

    expect(recognize).toHaveBeenCalledTimes(2);
    expect(res.status).toHaveBeenCalledWith(422);
    expect(res.json.mock.calls[0][0]).not.toHaveProperty('title');
  });
});

function callUrl(url ='https://recipes.example.com/soup') {
  const res = makeRes();
  const req = {
    method: 'POST',
    headers: { authorization: 'Bearer good' },
    body: { url },
  } as unknown as VercelRequest;
  return handler(req, res as unknown as VercelResponse).then(() => res);
}

const page = (html: string, status = 200, contentType = 'text/html; charset=utf-8') => ({
  status,
  contentType,
  text: html,
  url: 'https://recipes.example.com/soup',
});

const abortError = () =>
  Object.assign(new Error('The operation was aborted'), { name: 'AbortError', code: 'ABORT_ERR' });

describe('extract-recipe URL path', () => {
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    getUser.mockReset().mockResolvedValue({ uid: 'secret-uid-1', email: '', name: 'x' });
    setDoc.mockReset().mockResolvedValue(undefined);
    generateContent.mockReset();
    safeFetchText.mockReset();
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  const lifetimeStats = () => setDoc.mock.calls[0][1];

  it('a site that never answers (timeout) gets the blocked-site message and is counted', async () => {
    safeFetchText.mockRejectedValue(abortError());
    const res = await callUrl();

    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith({ error: BLOCKED_SITE_MESSAGE });
    expect(lifetimeStats().counts).toEqual({ failed: { inc: 1 } });
    expect(lifetimeStats().fallbackReasons).toEqual({ 'urlFetch-timeout': { inc: 1 } });
    expect(timingLines(log)).toHaveLength(1);
    expect(timingLines(log)[0]).toMatch(/kind=url method=failed/);
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('a dropped connection gets the blocked-site message', async () => {
    safeFetchText.mockRejectedValue(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    const res = await callUrl();

    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith({ error: BLOCKED_SITE_MESSAGE });
    expect(lifetimeStats().fallbackReasons).toEqual({ 'urlFetch-refused': { inc: 1 } });
  });

  it.each([401, 403, 429, 451, 503])('HTTP %i gets the blocked-site message', async (status) => {
    safeFetchText.mockResolvedValue(page('', status));
    const res = await callUrl();

    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith({ error: BLOCKED_SITE_MESSAGE });
    expect(lifetimeStats().fallbackReasons).toEqual({ [`urlFetch-http${status}`]: { inc: 1 } });
  });

  it.each([404, 410])('HTTP %i keeps "check the URL"', async (status) => {
    safeFetchText.mockResolvedValue(page('', status));
    const res = await callUrl();

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: BAD_URL_MESSAGE });
    expect(lifetimeStats().fallbackReasons).toEqual({ [`urlFetch-http${status}`]: { inc: 1 } });
  });

  it('a blocked or invalid address keeps "check the URL"', async () => {
    safeFetchText.mockRejectedValue(new UnsafeUrlError('That address is not allowed'));
    const res = await callUrl('http://127.0.0.1/');

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: BAD_URL_MESSAGE });
    expect(lifetimeStats().fallbackReasons).toEqual({ 'urlFetch-bad-url': { inc: 1 } });
  });

  it('a non-HTML response is counted as a failure', async () => {
    safeFetchText.mockResolvedValue(page('%PDF', 200, 'application/pdf'));
    const res = await callUrl();

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'URL does not point to an HTML page' });
    expect(lifetimeStats().fallbackReasons).toEqual({ 'urlFetch-not-html': { inc: 1 } });
  });

  const ldPage = (recipe: Record<string, unknown>) =>
    page(
      `<html><head><script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', ...recipe })}</script></head>` +
        '<body><p>Soup. 1 onion. Boil.</p></body></html>',
    );
  const LD_RECIPE = { name: 'Soup', recipeIngredient: ['1 onion'], recipeInstructions: ['Boil the onion'] };

  it.each([
    ['the JSON-LD image', { image: ['/ld.jpg'] }, 'https://recipes.example.com/ld.jpg'],
    ['a list of ImageObjects', { image: [{ '@type': 'ImageObject', url: '/ld.jpg' }] }, 'https://recipes.example.com/ld.jpg'],
    ['og:image when the JSON-LD image is malformed', { image: [{ toString: 1 }] }, 'https://recipes.example.com/og.jpg'],
    ['og:image when the JSON-LD has none', {}, 'https://recipes.example.com/og.jpg'],
  ])('takes the cover from %s', async (_name, extra, expected) => {
    const html = (ldPage({ ...LD_RECIPE, ...extra }).text as string).replace(
      '</head>',
      '<meta property="og:image" content="/og.jpg"></head>',
    );
    safeFetchText.mockResolvedValue(page(html));
    const res = await callUrl();

    expect(res.json.mock.calls[0][0].coverImage).toBe(expected);
  });

  it('JSON-LD with fields of an unexpected type still imports', async () => {
    const odd = { toString: 1 };
    safeFetchText.mockResolvedValue(
      ldPage({ name: odd, recipeIngredient: '1 onion', recipeInstructions: ['Boil'], recipeYield: [odd, 6], prepTime: 30, totalTime: ['PT45M'] }),
    );
    const res = await callUrl();

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toMatchObject({
      extractionMethod: 'url+structured',
      title: 'Recipe',
      servings: 6,
      prepTime: '',
      totalTime: '45 mins',
      ingredients: [{ originalText: '1 onion' }],
      steps: ['Boil'],
    });
  });

  it('JSON-LD with a method returns url+structured without calling Gemini', async () => {
    safeFetchText.mockResolvedValue(ldPage(LD_RECIPE));
    const res = await callUrl();

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toMatchObject({ extractionMethod: 'url+structured' });
    expect(lifetimeStats().counts).toEqual({ 'url+structured': { inc: 1 } });
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('takes ingredient headings from the page when the JSON-LD list is flat', async () => {
    const ld = { '@type': 'Recipe', ...LD_RECIPE, recipeIngredient: ['1 onion', '2 tbsp oil'] };
    safeFetchText.mockResolvedValue(
      page(
        `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body>` +
          '<h4>Ingredients</h4><ul><li>1 onion</li></ul><h5>For the dressing</h5><ul><li>2 tbsp oil</li></ul></body></html>',
      ),
    );
    const res = await callUrl();

    expect(res.json.mock.calls[0][0]).toMatchObject({
      extractionMethod: 'url+structured',
      ingredientSections: [
        { title: '', ingredients: [{ originalText: '1 onion' }] },
        { title: 'For the dressing', ingredients: [{ originalText: '2 tbsp oil' }] },
      ],
    });
  });

  it('no JSON-LD: Gemini structures the page text (url+gemini)', async () => {
    safeFetchText.mockResolvedValue(page('<html><body><p>Soup. 1 onion. Boil.</p></body></html>'));
    generateContent.mockResolvedValue(geminiText(RECIPE_JSON));
    const res = await callUrl();

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toMatchObject({ extractionMethod: 'url+gemini' });
    expect(lifetimeStats().counts).toEqual({ 'url+gemini': { inc: 1 } });
  });

  it('JSON-LD without a method and unparseable Gemini output keeps the partial recipe', async () => {
    safeFetchText.mockResolvedValue(ldPage({ ...LD_RECIPE, recipeInstructions: [] }));
    generateContent.mockResolvedValue(geminiText('not json'));
    const res = await callUrl();

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toMatchObject({ extractionMethod: 'url+structured' });
    expect(lifetimeStats().fallbackReasons).toEqual({ 'urlGemini-bad-json': { inc: 1 } });
  });

  it('no JSON-LD and unparseable Gemini output is a counted failure', async () => {
    safeFetchText.mockResolvedValue(page('<html><body><p>Soup. 1 onion. Boil.</p></body></html>'));
    generateContent.mockResolvedValue(geminiText('not json'));
    const res = await callUrl();

    expect(res.status).toHaveBeenCalledWith(422);
    expect(lifetimeStats().counts).toEqual({ failed: { inc: 1 } });
    expect(lifetimeStats().fallbackReasons).toEqual({ 'urlGemini-bad-json': { inc: 1 } });
  });

  it('a RECITATION block never suggests another route to the same content (ADR 0010)', async () => {
    safeFetchText.mockResolvedValue(page('<html><body><p>Soup. 1 onion. Boil.</p></body></html>'));
    generateContent.mockRejectedValue(new Error('Candidate was blocked due to RECITATION'));
    const res = await callUrl();

    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(422);
    const { error } = res.json.mock.calls[0][0] as { error: string };
    expect(error).not.toMatch(/photo|screenshot|paste/i);
    expect(lifetimeStats().fallbackReasons).toEqual({ 'urlGemini-recitation': { inc: 1 } });
  });
});

describe('extract-recipe logging', () => {
  let lines: () => Record<string, unknown>[];
  beforeEach(() => {
    getUser.mockReset().mockResolvedValue({ uid: 'secret-uid-1', email: '', name: 'x' });
    setDoc.mockReset().mockResolvedValue(undefined);
    generateContent.mockReset();
    recognize.mockReset();
    safeFetchText.mockReset();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    lines = () => [...log.mock.calls, ...error.mock.calls].map((c) => JSON.parse(String(c[0])));
  });
  afterEach(() => vi.restoreAllMocks());

  const MODEL_TEXT = 'Grandma’s secret stew: brown the beef slowly';

  it('logs the length and parse error of unparseable model output, never the output itself', async () => {
    generateContent.mockResolvedValue(geminiText(`${MODEL_TEXT} {not json`));
    recognize.mockResolvedValue({ text: 'OCR text of the stew recipe', confidence: 90, columnsReflowed: false });
    await call();

    const all = JSON.stringify(lines());
    expect(all).not.toContain('secret stew');
    expect(all).not.toContain('OCR text of the stew');
    const parseFailures = lines().filter((l) => String(l.msg).includes('JSON parse failure'));
    expect(parseFailures.length).toBeGreaterThan(0);
    expect(parseFailures[0]).toMatchObject({ endpoint: 'extract-recipe', outputLength: MODEL_TEXT.length + 10 });
    expect(parseFailures[0].parseError).toMatch(/^syntax-error/);
  });

  // Regression: unparseable vision output left visionError null, and the OCR
  // step's isRateLimitError(null) threw, so the request 500'd instead of
  // falling back to OCR.
  it('falls back to OCR when vision returns unparseable JSON', async () => {
    generateContent.mockResolvedValueOnce(geminiText('not json')).mockResolvedValue(geminiText(RECIPE_JSON));
    recognize.mockResolvedValue({ text: 'Soup\nBoil water', confidence: 90, columnsReflowed: false });
    const res = await call();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toMatchObject({ extractionMethod: 'ocr+gemini' });
  });

  it('logs unparseable URL output by length only', async () => {
    safeFetchText.mockResolvedValue(page('<html><body>Soup page</body></html>'));
    generateContent.mockResolvedValue(geminiText(MODEL_TEXT));
    await callUrl();

    expect(JSON.stringify(lines())).not.toContain('secret stew');
    expect(lines().find((l) => String(l.msg).startsWith('URL structuring'))).toMatchObject({ outputLength: MODEL_TEXT.length });
  });

  it('tags every line with the endpoint and never logs the uid', async () => {
    generateContent.mockResolvedValue(geminiText(RECIPE_JSON));
    await call();
    expect(lines().every((l) => l.endpoint === 'extract-recipe')).toBe(true);
    expect(JSON.stringify(lines())).not.toContain('secret-uid-1');
  });
});
