import { describe, it, expect, vi, beforeEach } from 'vitest';

// Stand-in for the tesseract worker: each test sets the page data it returns.
const { recognize, setParameters, terminate, created } = vi.hoisted(() => ({
  recognize: vi.fn(),
  setParameters: vi.fn(),
  terminate: vi.fn(async () => undefined),
  created: vi.fn(),
}));
vi.mock('tesseract.js', () => ({
  OEM: { LSTM_ONLY: 1 },
  PSM: { SINGLE_BLOCK: '6', SINGLE_CHAR: '10' },
  createWorker: async () => {
    created();
    return { setParameters, recognize, terminate };
  },
}));

import sharp from 'sharp';
import { getOcrEngine, preprocessForOcr, OcrAbortedError, MAX_INPUT_PIXELS } from './ocr';
import { reflowColumns } from './columnReflow';

const word = (text: string, x0: number, x1: number, y: number) => ({
  text,
  bbox: { x0, x1, y0: y, y1: y + 20 },
});

// Eight rows of "ingredient | method" with a wide gutter at x≈100-400.
function twoColumnPage() {
  const lines = Array.from({ length: 8 }, (_, i) => {
    const y = i * 30;
    const words = [word('2', 0, 20, y), word('tbsp', 25, 60, y), word(`oil${i}`, 65, 100, y), word('Stir', 400, 450, y), word(`well${i}`, 455, 500, y)];
    return { text: words.map((w) => w.text).join(' '), bbox: { x0: 0, x1: 500, y0: y, y1: y + 20 }, words };
  });
  const text = lines.map((l) => l.text).join('\n');
  return { text, confidence: 91, blocks: [{ paragraphs: [{ lines }] }] };
}

describe('TesseractEngine.recognize', () => {
  beforeEach(() => {
    recognize.mockReset();
    setParameters.mockReset();
    setParameters.mockResolvedValue(undefined);
  });

  it('returns rawText equal to text when no reflow happens', async () => {
    recognize.mockResolvedValue({ data: { text: 'Soup\n1 onion', confidence: 88, blocks: null } });
    const result = await getOcrEngine().recognize(Buffer.from('img'));
    expect(result.columnsReflowed).toBe(false);
    expect(result.text).toBe('Soup\n1 onion');
    expect(result.rawText).toBe('Soup\n1 onion');
  });

  it('keeps tesseract text as rawText when the columns are reflowed', async () => {
    const page = twoColumnPage();
    recognize.mockResolvedValue({ data: page });
    const result = await getOcrEngine().recognize(Buffer.from('img'));
    expect(result.columnsReflowed).toBe(true);
    expect(result.rawText).toBe(page.text);
    expect(result.text).not.toBe(page.text);
    // Left column first, then the method column
    expect(result.text.split('\n\n')[0]).toBe(Array.from({ length: 8 }, (_, i) => `2 tbsp oil${i}`).join('\n'));
  });

  it('returns the lines and flat text that text is rebuilt from (for the eval cache)', async () => {
    recognize.mockResolvedValue({ data: twoColumnPage() });
    const result = await getOcrEngine().recognize(Buffer.from('img'));
    expect(result.lines?.length).toBeGreaterThan(0);
    expect(reflowColumns(result.lines!) ?? result.flatText).toBe(result.text);
  });

  // A page whose first line starts with a misread fraction ("1%"), so the
  // fraction pass runs
  function fractionPage() {
    const words = [word('1%', 10, 45, 40), word('tsp', 55, 90, 40), word('salt', 100, 140, 40)];
    const lines = [{ text: '1% tsp salt', bbox: { x0: 10, x1: 140, y0: 40, y1: 60 }, words }];
    return { text: 'Soup\n1% tsp salt', confidence: 90, blocks: [{ paragraphs: [{ lines }] }] };
  }

  it('keeps the page read when fraction recovery fails', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    recognize.mockResolvedValue({ data: fractionPage() });
    // Not a decodable image, so the fraction pass throws while cropping
    const result = await getOcrEngine().recognize(Buffer.from('img'));
    expect(result.text).toBe('Soup\n1% tsp salt');
    expect(result.fractionsRecovered).toBe(0);
    expect(errors).toHaveBeenCalledWith('fraction recovery failed:', expect.any(String));
    errors.mockRestore();
  });

  it('fails the call when the worker settings cannot be restored, so the worker is dropped', async () => {
    const image = await sharp({ create: { width: 300, height: 120, channels: 3, background: '#ffffff' } }).png().toBuffer();
    recognize.mockResolvedValueOnce({ data: fractionPage() }).mockResolvedValue({ data: { text: '' } });
    setParameters.mockImplementation(async (params: Record<string, string>) => {
      if (params.tessedit_pageseg_mode === '6') throw new Error('worker gone');
    });
    await expect(getOcrEngine().recognize(image)).rejects.toThrow('worker gone');
  });
});

describe('preprocessForOcr input size', () => {
  it('prepares an ordinary photo', async () => {
    const image = await sharp({ create: { width: 2048, height: 1536, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();
    await expect(preprocessForOcr(image)).resolves.toBeInstanceOf(Buffer);
  });

  it(`refuses an image over ${MAX_INPUT_PIXELS / 1_000_000} MP before decoding it`, async () => {
    // Tiny on the wire (one colour compresses to almost nothing), huge once decoded
    const image = await sharp({ create: { width: 8000, height: 5001, channels: 3, background: '#ffffff' } }).png().toBuffer();
    await expect(preprocessForOcr(image)).rejects.toThrow(/pixel limit/i);
  });
});

describe('giving up on a page (AbortSignal)', () => {
  const blank = () => sharp({ create: { width: 300, height: 120, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const page = { data: { text: 'Soup', confidence: 90 } };
  beforeEach(() => {
    recognize.mockReset();
    setParameters.mockReset().mockResolvedValue(undefined);
    created.mockClear();
    terminate.mockClear();
  });

  it('a running page that is given up on rejects, its worker is killed, and the next page gets a fresh worker', async () => {
    const image = await blank();
    recognize.mockReturnValueOnce(new Promise(() => undefined)); // tesseract never answers (terminate doesn't settle it)
    const giveUp = new AbortController();
    const hung = getOcrEngine().recognize(image, giveUp.signal);
    await vi.waitFor(() => expect(recognize).toHaveBeenCalledTimes(1));
    const before = created.mock.calls.length;

    giveUp.abort();
    await expect(hung).rejects.toBeInstanceOf(OcrAbortedError);
    expect(terminate).toHaveBeenCalled();

    recognize.mockResolvedValue(page);
    const next = await getOcrEngine().recognize(image); // the queue moved on
    expect(next.text).toBe('Soup');
    expect(next.coldWorker).toBe(true);
    expect(created.mock.calls.length).toBe(before + 1);
  });

  it('a page given up on while queued is skipped and does not kill the job running ahead of it', async () => {
    const image = await blank();
    let finishFirst: (v: unknown) => void = () => undefined;
    recognize.mockReturnValueOnce(new Promise((resolve) => { finishFirst = resolve; })).mockResolvedValue(page);
    const first = getOcrEngine().recognize(image); // another request's page, running
    await vi.waitFor(() => expect(recognize).toHaveBeenCalledTimes(1));
    const giveUp = new AbortController();
    const queued = getOcrEngine().recognize(image, giveUp.signal);

    giveUp.abort();
    finishFirst(page);
    await expect(first).resolves.toMatchObject({ text: 'Soup' });
    await expect(queued).rejects.toBeInstanceOf(OcrAbortedError);
    expect(recognize).toHaveBeenCalledTimes(1); // the abandoned page never ran
    expect(terminate).not.toHaveBeenCalled();
  });
});
