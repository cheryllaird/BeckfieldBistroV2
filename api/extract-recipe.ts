import type { VercelRequest, VercelResponse } from '@vercel/node';
import { GoogleGenerativeAI, type Part } from '@google/generative-ai';
import { getUser } from './_utils/auth.js';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { decryptSecret, type EncryptedValue } from './_utils/crypto.js';
import { getOcrEngine, preprocessForOcr, assessOcrQuality, type OcrResult } from './_utils/ocr.js';
import { parseRecipeText } from './_utils/recipeTextParser.js';
import {
  flattenInstructions,
  parseIsoDuration,
} from './_utils/recipeParsers.js';
import { buildPageIngredientSections } from './_utils/ingredientHeadings.js';
import { safeFetchText } from './_utils/safeFetch.js';
import {
  BAD_URL_MESSAGE,
  BLOCKED_SITE_MESSAGE,
  classifyFetchError,
  classifyFetchStatus,
  type FetchFailure,
} from './_utils/fetchErrors.js';
import {
  createTimer,
  durationBucket,
  formatTimingLine,
  type GeminiCallInfo,
  type Timer,
} from './_utils/extractionTiming.js';
import { parsePhotoInput, type PhotoPage } from './_utils/photoInput.js';
import { createLogger, type Logger } from './_utils/log.js';

// Vercel rejects request bodies over 4.5 MB before the function runs, so the
// real ceiling is the platform's. The client keeps all pages together under
// 3.8 MB (src/lib/recipeExtraction.ts); anything bigger gets a 413.
export const config = {
  api: {
    bodyParser: {
      sizeLimit: '4mb',
    },
  },
};

const SYSTEM_PROMPT =
  'You are a recipe extraction assistant. When given a recipe — either as an image (from a cookbook, handwritten card, screenshot, or printed page) or as text scraped from a webpage — extract the recipe details and return ONLY a valid JSON object — no markdown, no explanation, no code fences.';

const RECIPE_JSON_SCHEMA = `{
  "title": "string — the recipe name",
  "source": "string — cookbook name, website, or 'Photo Upload' if unknown",
  "servings": number,
  "prepTime": "string — e.g. '15 mins', or '' if not shown",
  "totalTime": "string — e.g. '45 mins', or '' if not shown",
  "ingredientSections": [
    {
      "title": "string — section heading, e.g. 'For the dressing' or '' if there is only one unlabeled group",
      "ingredients": [
        {
          "name": "string — the ingredient as written, minus its quantity and unit. Keep every descriptive note exactly as the source has it (e.g. '2 spring onions, thin strips' → 'spring onions, thin strips'; '1 onion, finely chopped' → 'onion, finely chopped')",
          "quantity": number,
          "unit": "string — e.g. 'cup', 'g', 'tbsp', or '' if none",
          "originalText": "string — the ingredient line exactly as written, e.g. '2 cups flour'"
        }
      ]
    }
  ],
  "steps": ["string — one entry per numbered step or paragraph in the source method"]
}`;

// Added before USER_PROMPT when a request sends more than one photo (ADR 0021).
function pagesNote(count: number): string {
  return `The ${count} images are consecutive pages of ONE recipe, in reading order (image 1 is the first page). Read them together and return a single recipe: the ingredients and steps continue from one page to the next.`;
}

const USER_PROMPT = `Extract the recipe and return a JSON object with exactly these fields:

${RECIPE_JSON_SCHEMA}

Rules:
- Return ONLY the JSON object. No markdown. No explanation.
- Do not pad or elaborate; keep each step faithful to the source wording.
- If all ingredients belong to one unlabeled group, use a single section with title "".
- If ingredients are split into named groups (e.g. main dish + dressing + sauce), create one section per group with a descriptive title.
- If a field cannot be determined, use sensible defaults: empty string for strings, 4 for servings, empty arrays for arrays.
- Keep "originalText" as faithful to the source as possible.
- Match the "steps" array to the recipe's own method structure: create exactly one array entry per numbered step or paragraph in the source. Do NOT break a step into smaller pieces than the recipe does, and do NOT merge separate steps together.
- If the recipe numbers its steps (1, 2, 3…), produce one entry per number, preserving that grouping — even when a single numbered step spans several sentences.`;

// OCR path: the photo is transcribed deterministically by tesseract and only
// the TEXT reaches Gemini, which structures it. The verbatim rules below keep
// the output accurate to the scanned source. This path is never used to retry
// content Gemini has already blocked for RECITATION — see the photo ladder.
const OCR_SYSTEM_PROMPT =
  'You are a recipe extraction assistant. You are given raw OCR text scanned from a photo of a recipe (cookbook page, recipe card, or printout). Structure it and return ONLY a valid JSON object — no markdown, no explanation, no code fences.';

function ocrUserPrompt(ocrText: string): string {
  return `The following is raw OCR text scanned from a photo of a recipe. Structure it into a JSON object with exactly these fields:

${RECIPE_JSON_SCHEMA}

Rules:
- Return ONLY the JSON object. No markdown. No explanation.
- The text comes from OCR and may contain artifacts: words broken by hyphenation at line ends, 1/l/I and 0/O confusions, stray punctuation. Fix ONLY obvious character-level OCR errors.
- Copy each ingredient's "originalText" verbatim from the OCR text (character-level fixes only). Never rewrite, reorder, or normalize it.
- Each entry in "steps" must preserve the source wording from the OCR text exactly. Do not paraphrase, summarise, or embellish.
- Ignore page numbers, running headers and footers, and photo captions that are not part of the recipe.
- If all ingredients belong to one unlabeled group, use a single section with title "".
- If ingredients are split into named groups (e.g. main dish + dressing + sauce), create one section per group with a descriptive title.
- If a field cannot be determined, use sensible defaults: empty string for strings, 4 for servings, empty arrays for arrays.
- Match the "steps" array to the recipe's own method structure: create exactly one array entry per numbered step or paragraph in the source. Do NOT break a step into smaller pieces than the recipe does, and do NOT merge separate steps together.
- If the recipe numbers its steps (1, 2, 3…), produce one entry per number, preserving that grouping — even when a single numbered step spans several sentences.

OCR text:
${ocrText.slice(0, 20_000)}`;
}

function resolveUrl(imageUrl: string, pageUrl: string): string {
  try {
    return new URL(imageUrl, pageUrl).href;
  } catch {
    return imageUrl;
  }
}

function extractPageImage(html: string, pageUrl: string): string {
  // JSON-LD first (most reliable for recipe sites)
  const scriptRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    try {
      const data = JSON.parse(match[1]) as Record<string, unknown>;
      const items: unknown[] = Array.isArray(data['@graph']) ? (data['@graph'] as unknown[]) : [data];
      for (const item of items) {
        const rec = item as Record<string, unknown>;
        if (rec['@type'] === 'Recipe') {
          const img = rec.image;
          let imgUrl = '';
          if (typeof img === 'string') imgUrl = img;
          else if (Array.isArray(img)) imgUrl = String(img[0] ?? '');
          else if (img && typeof img === 'object') imgUrl = String((img as Record<string, unknown>).url ?? '');
          if (imgUrl) return resolveUrl(imgUrl, pageUrl);
        }
      }
    } catch { /* skip malformed JSON-LD */ }
  }

  // og:image fallback
  const og =
    html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  if (og?.[1]) return resolveUrl(og[1], pageUrl);

  // twitter:image fallback
  const tw =
    html.match(/<meta[^>]+(?:name|property)=["']twitter:image["'][^>]+content=["']([^"']+)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']twitter:image["']/i);
  if (tw?.[1]) return resolveUrl(tw[1], pageUrl);

  return '';
}

function stripHtml(html: string): string {
  return html
    .replace(/<(script|style|noscript|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 8000);
}

function isRateLimitError(err: unknown): boolean {
  // Null when vision ran but returned unparseable JSON (no error thrown).
  const e = (err ?? {}) as Record<string, unknown>;
  const status = (e.status ?? e.httpStatus ?? e.statusCode) as number | undefined;
  const message = err instanceof Error ? err.message : String(err);
  return (
    status === 429 ||
    message.includes('429') ||
    message.includes('RESOURCE_EXHAUSTED') ||
    message.toLowerCase().includes('too many requests') ||
    message.toLowerCase().includes('quota exceeded')
  );
}

// 503 UNAVAILABLE — the model is temporarily overloaded ("high demand"). Unlike
// a rate limit this is transient and not tied to our quota, so it's worth
// retrying the same model after a short backoff before giving up.
function isOverloadError(err: unknown): boolean {
  // Null when vision ran but returned unparseable JSON (no error thrown).
  const e = (err ?? {}) as Record<string, unknown>;
  const status = (e.status ?? e.httpStatus ?? e.statusCode) as number | undefined;
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    status === 503 ||
    message.includes('503') ||
    message.includes('unavailable') ||
    message.includes('overloaded') ||
    message.includes('high demand') ||
    message.includes('try again later')
  );
}

// A Gemini call that ran past its per-call time limit. The SDK aborts it and
// throws GoogleGenerativeAIAbortError ("Request aborted when fetching …"). An
// overloaded model often hangs rather than answering 503, so this is treated
// like an overload: move on to the fallback model, and tell the user Gemini is
// busy if nothing else works.
// The same timer also covers reading the response body; an abort there comes
// through unwrapped as a plain AbortError.
function isTimeoutError(err: unknown): boolean {
  if (err instanceof Error && (err.name === 'GoogleGenerativeAIAbortError' || err.name === 'AbortError')) return true;
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return message.includes('request aborted');
}

// The request's time budget ran out before another Gemini call could start.
// Vercel kills the function at 60 s (vercel.json); stopping at ~50 s leaves room
// to write analytics and send a clear "busy, try again" instead of a cut-off.
export class DeadlineError extends Error {
  constructor() {
    super('extract-recipe: request deadline reached');
    this.name = 'DeadlineError';
  }
}

// Time budget for one extraction request, all Gemini calls included.
export const REQUEST_BUDGET_MS = 50_000;
// Longest a call to the primary model may run. When the primary is overloaded
// it tends to hang rather than answer, so it gets a short leash and a hang goes
// straight to the fallback, which then has the rest of the budget (less the
// OCR reserve on the photo path): on 2026-12-07 the fallback needed 26 s while
// the primary hung for 38–49 s (#275).
export const PRIMARY_CALL_TIMEOUT_MS = 12_000;
// Don't start a Gemini call with less than this left: it doesn't reliably finish
// in less, so starting would only push the request into Vercel's limit. OCR has
// its own minimums (OCR_START_MIN_MS, OCR_LATER_PAGE_MIN_MS).
const MIN_REMAINING_MS = 15_000;
// Held back from photo vision for OCR (#296). Without it a slow fallback could
// use the whole budget, so a hang or a RECITATION block ended as "busy, try
// again" instead of reaching OCR and the local parser (ADR 0010). One page's
// worth: later pages need OCR_LATER_PAGE_MIN_MS each to start (ocrPages), and the
// read ends as "too many pages" when they don't fit. Trade-off: a fallback
// slower than ~23 s now ends as an OCR result rather than a Gemini one.
export const OCR_RESERVE_MS = MIN_REMAINING_MS;
// Least time left to start OCR on a page after the first. The worker is warm by
// then, so a page takes a few seconds: on 2026-12-11 a cold first page took 5 s
// in all, yet page 2 wasn't started with 13.7 s left under the old 15 s gate.
// Starting is safe either way, as every page is raced against the budget.
export const OCR_LATER_PAGE_MIN_MS = 6_000;
// Least time left to start OCR at all (the first page, cold worker). Kept well
// under OCR_RESERVE_MS: a fallback that hangs to its cap is aborted a little
// late, so the reserve is never quite all there afterwards. With the gate equal
// to the reserve, every such hang ended as "busy" with 14.5 s left (2026-12-11,
// 18:12 and 18:14 UTC). A cold first page took 5–9 s in production that day,
// and OCR is raced against the budget, so starting can't overrun it.
export const OCR_START_MIN_MS = 10_000;

// RECITATION — Gemini blocks a candidate when its OUTPUT reproduces copyrighted
// material (published cookbooks, recipe sites) too closely. It is the generated
// text that is flagged, not the prompt, and it is not tied to quota. The block
// is respected: once Gemini declines a recipe for RECITATION, no other Gemini
// call is made for that request. Photos fall to deterministic OCR + local
// parsing (no model), and a URL returns its partial JSON-LD or a clear "enter it
// manually" 422.
function isRecitationError(err: unknown): boolean {
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return message.includes('recitation');
}

// Why a Gemini step didn't produce a recipe — recorded with the extraction
// metric so fallback causes (above all RECITATION) can be counted.
type GeminiFailure = 'recitation' | 'rate-limit' | 'overload' | 'timeout' | 'deadline' | 'error' | 'bad-json';

function classifyGeminiError(err: unknown): GeminiFailure {
  if (err instanceof DeadlineError) return 'deadline';
  if (isRecitationError(err)) return 'recitation';
  if (isRateLimitError(err)) return 'rate-limit';
  if (isTimeoutError(err)) return 'timeout';
  if (isOverloadError(err)) return 'overload';
  return 'error';
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function generateWithModel(
  genAI: GoogleGenerativeAI,
  modelName: string,
  parts: (string | Part)[],
  systemInstruction: string,
  timeoutMs: number,
): Promise<string> {
  const model = genAI.getGenerativeModel({ model: modelName, systemInstruction }, { timeout: timeoutMs });
  return model.generateContent(parts).then((r) => r.response.text());
}

// How long the next Gemini call may run (at most `capMs`, never past the
// request's budget), or a DeadlineError when too little is left to start one.
function nextCallTimeout(remainingMs: () => number, capMs = Infinity): number {
  const left = remainingMs();
  if (left < MIN_REMAINING_MS) throw new DeadlineError();
  return Math.min(capMs, left);
}

async function callGeminiWithRetry(
  genAI: GoogleGenerativeAI,
  parts: (string | Part)[],
  systemInstruction: string,
  remainingMs: () => number,
  log: Logger,
  onInfo?: (info: GeminiCallInfo) => void,
): Promise<string> {
  const PRIMARY = 'gemini-3.1-flash-lite';
  const FALLBACK = 'gemini-3.5-flash';
  // One retry of the primary on a transient 503 overload, then the fallback
  // model. A primary call that times out (PRIMARY_CALL_TIMEOUT_MS) is not
  // retried: it goes straight to the fallback, which may use the rest of the
  // budget (#275). A rate-limit (429) does NOT retry the same model — retrying
  // wastes the daily RPD allowance — it drops straight to the fallback's
  // separate quota bucket. RECITATION and any other error are surfaced to the
  // caller to handle.
  const backoffsMs = [0, 1000];
  let lastPrimaryError: unknown = null;
  let attempts = 0;

  for (let attempt = 0; attempt < backoffsMs.length; attempt++) {
    if (backoffsMs[attempt] > 0) await sleep(backoffsMs[attempt]);
    const timeoutMs = nextCallTimeout(remainingMs, PRIMARY_CALL_TIMEOUT_MS);
    attempts = attempt + 1;
    log.info('gemini attempt', { model: PRIMARY, attempt: attempts, of: backoffsMs.length });
    onInfo?.({ model: PRIMARY, attempts });
    try {
      return await generateWithModel(genAI, PRIMARY, parts, systemInstruction, timeoutMs);
    } catch (err) {
      log.error('gemini failed', err, { model: PRIMARY });
      lastPrimaryError = err;
      if (isTimeoutError(err)) break; // hung — don't wait on it again, try the fallback
      if (isOverloadError(err)) {
        if (attempt < backoffsMs.length - 1) continue; // transient — retry primary
        break; // out of retries — try the fallback model
      }
      if (isRateLimitError(err)) break; // quota — go straight to fallback
      throw err; // RECITATION or anything else — the caller handles the fallback
    }
  }

  // Quota/overload/timeout — try the fallback model on its separate quota bucket.
  let timeoutMs: number;
  try {
    timeoutMs = nextCallTimeout(remainingMs);
  } catch (deadline) {
    // Out of time for the fallback: a quota error still says "quota", not "busy".
    throw isRateLimitError(lastPrimaryError) ? lastPrimaryError : deadline;
  }
  log.info('gemini fallback', { model: FALLBACK, from: PRIMARY });
  onInfo?.({ model: FALLBACK, attempts: attempts + 1 });
  return generateWithModel(genAI, FALLBACK, parts, systemInstruction, timeoutMs);
}

function parseRecipeJson(rawText: string): Record<string, unknown> | null {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Why model output didn't parse as JSON, without any of the output itself: the
 * parser's message can quote the offending text, so only its shape is kept.
 */
function jsonParseError(rawText: string): string {
  const cleaned = rawText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    const parsed: unknown = JSON.parse(cleaned);
    return Array.isArray(parsed) ? 'array' : typeof parsed === 'object' && parsed !== null ? 'none' : `not-object:${typeof parsed}`;
  } catch (err) {
    if (!cleaned) return 'empty';
    const pos = err instanceof Error ? /position (\d+)/.exec(err.message)?.[1] : undefined;
    return pos ? `syntax-error-at:${pos}` : 'syntax-error';
  }
}

function coerceIngredientSections(data: Record<string, unknown>) {
  const parseIngredient = (ing: Record<string, unknown>) => ({
    name: String(ing.name ?? ''),
    quantity: Number(ing.quantity) || 0,
    unit: String(ing.unit ?? ''),
    originalText: String(ing.originalText ?? ''),
  });

  return Array.isArray(data.ingredientSections)
    ? (data.ingredientSections as Record<string, unknown>[]).map((sec) => ({
        title: String(sec.title ?? ''),
        ingredients: Array.isArray(sec.ingredients)
          ? (sec.ingredients as Record<string, unknown>[]).map(parseIngredient)
          : [],
      }))
    : Array.isArray(data.ingredients)
      ? [{ title: '', ingredients: (data.ingredients as Record<string, unknown>[]).map(parseIngredient) }]
      : [{ title: '', ingredients: [] }];
}

// Records which extraction path produced (or failed to produce) a recipe, so
// the fallback rate can be watched over time and the method order revisited if
// one path starts dominating. Aggregated lifetime + per-day counters live in
// Firestore under analytics/; failures never block or fail the request.
//
// `fallbackReasons` names each Gemini step that was tried and didn't produce
// the recipe, as `<step>-<reason>` (e.g. 'vision-recitation',
// 'ocrGemini-bad-json', 'urlGemini-overload'). Each is counted under
// `fallbackReasons` beside `counts`, so `counts` is unchanged by it.
//
// `timing` adds aggregate duration buckets (`durations.<method>.<bucket>`, from
// the request start to just before this write) and, for photo requests where
// OCR ran, an `ocrCold` or `ocrWarm` count. Counters only: no ids or content.
interface RecordTiming {
  durationMs: number;
  ocrCold?: boolean;
}

async function recordExtractionMethod(
  method: string,
  log: Logger,
  fallbackReasons: string[] = [],
  timing?: RecordTiming,
): Promise<void> {
  log.info('extraction method', {
    extractionMethod: method,
    ...(fallbackReasons.length ? { fallbackReasons: fallbackReasons.join(',') } : {}),
  });
  try {
    const db = getFirestore();
    const inc = FieldValue.increment(1);
    const day = new Date().toISOString().slice(0, 10);
    const reasons = fallbackReasons.length
      ? { fallbackReasons: Object.fromEntries(fallbackReasons.map((r) => [r, inc])) }
      : {};
    const durations = timing
      ? { durations: { [method]: { [durationBucket(timing.durationMs)]: inc } } }
      : {};
    const ocrWorker =
      timing?.ocrCold === undefined ? {} : timing.ocrCold ? { ocrCold: inc } : { ocrWarm: inc };
    await Promise.all([
      db.collection('analytics').doc('extractionStats').set(
        { counts: { [method]: inc }, ...reasons, ...durations, ...ocrWorker, total: inc, updatedAt: FieldValue.serverTimestamp() },
        { merge: true },
      ),
      db.collection('analytics').doc(`extractionStats-${day}`).set(
        { counts: { [method]: inc }, ...reasons, ...durations, ...ocrWorker, total: inc, date: day },
        { merge: true },
      ),
    ]);
  } catch (err) {
    log.error('failed to record extraction metric', err);
  }
}

function buildRecipePayload(data: Record<string, unknown>, defaultSource: string): Record<string, unknown> {
  const ingredientSections = coerceIngredientSections(data);
  return {
    title: String(data.title ?? 'Extracted Recipe'),
    source: String(data.source ?? defaultSource),
    servings: Number(data.servings) || 4,
    prepTime: String(data.prepTime ?? ''),
    totalTime: String(data.totalTime ?? ''),
    ingredientSections,
    ingredients: ingredientSections.flatMap((s) => s.ingredients),
    steps: Array.isArray(data.steps) ? data.steps.map(String) : [],
  };
}

interface JsonLdRecipe {
  name?: string;
  recipeIngredient?: string[];
  // schema.org allows a single Text value as well as an array, so this is
  // `unknown` — flattenInstructions normalizes every shape.
  recipeInstructions?: unknown;
  recipeYield?: string | number;
  prepTime?: string;
  totalTime?: string;
}

// Finds a schema.org/Recipe node in the page's JSON-LD structured data — the
// site's own machine-readable recipe, so it is exact to source and needs no model.
function findJsonLdRecipe(html: string): JsonLdRecipe | null {
  const scriptRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    try {
      const data = JSON.parse(match[1]) as unknown;
      const graph = (data as Record<string, unknown>)['@graph'];
      const items: unknown[] = Array.isArray(data) ? data : Array.isArray(graph) ? graph : [data];
      for (const item of items) {
        const type = (item as Record<string, unknown>)?.['@type'];
        if (type === 'Recipe' || (Array.isArray(type) && type.includes('Recipe'))) {
          return item as JsonLdRecipe;
        }
      }
    } catch {
      /* skip malformed JSON-LD */
    }
  }
  return null;
}

// Structures a JSON-LD recipe into the response shape, or null when it carries
// neither ingredients nor steps (nothing worth returning).
function jsonLdToRecipe(ld: JsonLdRecipe, source: string, html: string): Record<string, unknown> | null {
  const ingredientSections = buildPageIngredientSections(html, ld.recipeIngredient ?? []);
  const ingredients = ingredientSections.flatMap((s) => s.ingredients);
  const steps = flattenInstructions(ld.recipeInstructions ?? []);
  if (ingredients.length === 0 && steps.length === 0) return null;
  const servings = parseInt(String(ld.recipeYield ?? '').match(/\d+/)?.[0] ?? '4', 10) || 4;
  return {
    title: String(ld.name ?? 'Recipe'),
    source,
    servings,
    prepTime: parseIsoDuration(ld.prepTime),
    totalTime: parseIsoDuration(ld.totalTime),
    ingredientSections,
    ingredients,
    steps,
  };
}

const GEMINI_BUSY_MESSAGE = 'Gemini is experiencing high demand right now. Please try again in a moment.';
export const TOO_MANY_PAGES_MESSAGE =
  'There were too many pages to read in time. Try again with fewer pages, or add the rest by hand.';

// Joins per-page OCR results into one, in page order, so the quality gate and
// the parsers see the whole recipe. Confidence is weighted by text length.
function combineOcrPages(pages: OcrResult[]): OcrResult {
  if (pages.length === 1) return pages[0];
  const weights = pages.map((p) => Math.max(1, p.text.trim().length));
  const total = weights.reduce((a, b) => a + b, 0);
  return {
    text: pages.map((p) => p.text.trim()).join('\n\n'),
    rawText: pages.map((p) => p.rawText.trim()).join('\n\n'),
    confidence: pages.reduce((sum, p, i) => sum + p.confidence * weights[i], 0) / total,
    columnsReflowed: pages.some((p) => p.columnsReflowed),
    coldWorker: pages[0].coldWorker,
  };
}

type OcrPagesResult =
  | { kind: 'ok'; ocr: OcrResult }
  | { kind: 'crashed' }
  | { kind: 'out-of-time' };

// Resolves with `work`, or with OUT_OF_TIME once `ms` have passed, whichever is first.
const OUT_OF_TIME = Symbol('out-of-time');
async function withinTime<T>(work: Promise<T>, ms: number): Promise<T | typeof OUT_OF_TIME> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof OUT_OF_TIME>((resolve) => {
    timer = setTimeout(() => resolve(OUT_OF_TIME), Math.max(0, ms));
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// OCR every page in order. Each page after the first needs OCR_LATER_PAGE_MIN_MS
// left to start, and every page must finish within what's left of the request
// budget: a slow page would otherwise run into Vercel's limit and the user
// would get a bare 504. Either way the whole read stops, so the user never gets
// a recipe with pages missing. Any page failing fails the read too.
async function ocrPages(pages: PhotoPage[], timer: Timer, remainingMs: () => number, log: Logger): Promise<OcrPagesResult> {
  const results: OcrResult[] = [];
  for (let i = 0; i < pages.length; i++) {
    if (i > 0 && remainingMs() < OCR_LATER_PAGE_MIN_MS) return { kind: 'out-of-time' };
    try {
      const giveUp = new AbortController();
      const page = timer.stage('ocrPreprocess', () => preprocessForOcr(Buffer.from(pages[i].base64, 'base64')))
        .then((prepared) => timer.stage('ocr', () => getOcrEngine().recognize(prepared, giveUp.signal)));
      const ocr = await withinTime(page, remainingMs());
      if (ocr === OUT_OF_TIME) {
        // Nobody will wait for this page: if it's still queued it is skipped,
        // and if it's running its worker is killed, so later requests on this
        // instance don't queue behind it.
        page.catch(() => undefined);
        giveUp.abort();
        return { kind: 'out-of-time' };
      }
      if (i === 0 && ocr.coldWorker !== undefined) timer.ocrCold(ocr.coldWorker);
      results.push(ocr);
    } catch (err) {
      log.error('OCR failed', err, { page: i + 1 });
      return { kind: 'crashed' };
    }
  }
  return { kind: 'ok', ocr: combineOcrPages(results) };
}

function sendGeminiError(res: VercelResponse, err: unknown): VercelResponse {
  if (isRateLimitError(err)) {
    return res.status(429).json({
      error: 'Your Gemini API key has hit its rate limit or daily quota. Wait a bit and try again, or upgrade your key at aistudio.google.com.',
    });
  }
  if (err instanceof DeadlineError || isTimeoutError(err) || isOverloadError(err)) {
    return res.status(503).json({ error: GEMINI_BUSY_MESSAGE });
  }
  if (isRecitationError(err)) {
    return res.status(422).json({
      error: 'The AI declined to copy this recipe because it closely matches a copyrighted source. Please enter it manually.',
    });
  }
  return res.status(502).json({ error: 'AI service error. Please try again.' });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const timer: Timer = createTimer();
  const log = createLogger(req, 'extract-recipe');
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Verify Firebase ID token
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Missing authorization token' });
  }

  const user = await timer.stage('auth', () => getUser(req));
  if (!user) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  const { uid } = user;
  log.setUser(uid, user.email);

  // Validate request body. Photos come as `images` (1–4 pages) or the legacy
  // single `base64`; anything malformed is refused before any work is done.
  const photoInput = parsePhotoInput(req.body);
  if (photoInput.kind === 'invalid') {
    return res.status(400).json({ error: photoInput.error });
  }
  const pages = photoInput.kind === 'photos' ? photoInput.pages : [];
  const { url } = req.body ?? {};
  const hasImage = pages.length > 0;
  const hasUrl = typeof url === 'string' && url.length > 0;

  if (!hasImage && !hasUrl) {
    return res.status(400).json({ error: 'Provide either images or a url' });
  }

  // Each user supplies their own Gemini API key so usage is billed to them,
  // not a single shared key — there is no server-wide fallback. The key is
  // looked up and decrypted here rather than accepted from the client, so it
  // never has to cross the wire on every extraction request.
  const profileSnap = await timer.stage('profile', () =>
    getFirestore().collection('users').doc(uid).collection('meta').doc('profile').get(),
  );
  const encrypted = profileSnap.data()?.geminiApiKeyEncrypted as EncryptedValue | undefined;
  if (!encrypted) {
    return res.status(400).json({ error: 'Add your Gemini API key in Settings to extract recipes.' });
  }

  let apiKey: string;
  try {
    apiKey = decryptSecret(encrypted);
  } catch (err) {
    log.error('failed to decrypt Gemini API key', err);
    return res.status(500).json({ error: 'Could not read your API key. Please re-enter it in Settings.' });
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  // What's left of this request's time budget (#275). Measured from the start
  // of the handler, so auth and the profile read count against it.
  const remainingMs = () => REQUEST_BUDGET_MS - timer.elapsed();

  // Every request that gets past this point ends at exactly one finish() call:
  // it counts the method (with duration bucket) and logs the one timing line.
  // The duration is measured up to the analytics write; the line also shows
  // how long that write took.
  const kind = hasImage ? 'photo' : 'url';
  const finish = async (method: string, reasons: string[] = []) => {
    const durationMs = timer.elapsed();
    const ocrCold = kind === 'photo' ? timer.snapshot(kind, method).ocrCold : undefined;
    await timer.stage('analytics', () => recordExtractionMethod(method, log, reasons, { durationMs, ocrCold }));
    log.info(formatTimingLine(timer.snapshot(kind, method)));
  };

  if (hasImage) {
    const base64Length = pages.reduce((n, p) => n + p.base64.length, 0);
    log.info('photo received', { pages: pages.length, base64Length, mediaTypes: pages.map((p) => p.mediaType).join(',') });
    // One vision call for the whole set: every page, in order, then the prompt.
    const imageParts: (string | Part)[] = [
      ...pages.map((p): Part => ({ inlineData: { mimeType: p.mediaType, data: p.base64 } })),
      ...(pages.length > 1 ? [pagesNote(pages.length)] : []),
      USER_PROMPT,
    ];

    // 1. VISION FIRST — Gemini reads the photo directly; it's the most accurate
    //    transcriber when it isn't blocked. A RECITATION block throws here and
    //    drops to OCR + the local parser, with no further Gemini call.
    //    forceOcr skips vision entirely (debug / rollback lever).
    let visionError: unknown = null;
    // Why each Gemini step fell through, for the extraction metric.
    const fallbackReasons: string[] = [];
    if (req.body.forceOcr === true) {
      fallbackReasons.push('vision-forced');
    } else {
      try {
        // Vision may not use the time OCR needs (#296).
        const visionRemainingMs = () => remainingMs() - OCR_RESERVE_MS;
        const raw = await timer.stage('vision', () =>
          callGeminiWithRetry(genAI, imageParts, SYSTEM_PROMPT, visionRemainingMs, log, (i) => timer.gemini('vision', i)),
        );
        const data = parseRecipeJson(raw);
        if (data) {
          await finish('gemini-vision');
          return res.status(200).json({ ...buildRecipePayload(data, 'Photo Upload'), extractionMethod: 'gemini-vision' });
        }
        // Model output can contain recipe text: log its length, never the text.
        log.error('vision: JSON parse failure, falling back to OCR', undefined, { outputLength: raw.length, parseError: jsonParseError(raw) });
        fallbackReasons.push('vision-bad-json');
      } catch (err) {
        visionError = err;
        fallbackReasons.push(`vision-${classifyGeminiError(err)}`);
        log.error('vision failed, falling back to OCR', err, { recitation: isRecitationError(err) });
      }
    }

    // Out of time for OCR (OCR_START_MIN_MS): stop here rather than run into
    // Vercel's 60 s limit. The user is told why vision
    // failed (a RECITATION block is not "try again", #296); with no vision error,
    // "busy, try again".
    if (remainingMs() < OCR_START_MIN_MS) {
      fallbackReasons.push('ocr-deadline');
      log.info('deadline reached before OCR');
      await finish('failed', fallbackReasons);
      return sendGeminiError(res, visionError ?? new DeadlineError());
    }

    // 2. OCR FALLBACK — transcribe each page deterministically, in order, then
    //    structure the joined text. A RECITATION on vision covers the whole set:
    //    the joined text only ever reaches the local parser (ADR 0010, 0021).
    const read = await ocrPages(pages, timer, remainingMs, log);
    if (read.kind === 'out-of-time') {
      log.info('deadline reached during OCR', { pages: pages.length });
      if (pages.length === 1) {
        // One slow page: nothing to remove, so it's the same answer as running
        // out of time before OCR.
        fallbackReasons.push('ocr-deadline');
        await finish('failed', fallbackReasons);
        return sendGeminiError(res, visionError ?? new DeadlineError());
      }
      fallbackReasons.push('ocr-too-many-pages');
      await finish('failed', fallbackReasons);
      return res.status(422).json({ error: TOO_MANY_PAGES_MESSAGE });
    }
    const ocr = read.kind === 'ok' ? read.ocr : null;
    const gate = ocr ? assessOcrQuality(ocr) : { ok: false, reason: 'ocr-crashed' };

    if (gate.ok && ocr) {
      const ocrText = ocr.text.trim();
      log.info('ocr result', { confidence: Math.round(ocr.confidence), chars: ocrText.length, columnsReflowed: ocr.columnsReflowed });

      // 2a. Structure the OCR TEXT with Gemini — skip when vision already showed
      //     the key is over quota (the same key would just fail again), and when
      //     Gemini declined the recipe for RECITATION: that block is respected,
      //     never routed around by handing the same content back as text.
      if (!isRateLimitError(visionError) && !isRecitationError(visionError)) {
        try {
          const raw = await timer.stage('ocrGemini', () =>
            callGeminiWithRetry(genAI, [ocrUserPrompt(ocrText)], OCR_SYSTEM_PROMPT, remainingMs, log, (i) => timer.gemini('ocrGemini', i)),
          );
          const structured = parseRecipeJson(raw);
          if (structured) {
            await finish('ocr+gemini', fallbackReasons);
            return res.status(200).json({
              ...buildRecipePayload(structured, 'Photo Upload'),
              extractionMethod: 'ocr+gemini',
              ocrText: ocrText.slice(0, 15_000),
            });
          }
          log.error('OCR structuring: JSON parse failure', undefined, { outputLength: raw.length, parseError: jsonParseError(raw) });
          fallbackReasons.push('ocrGemini-bad-json');
        } catch (err) {
          fallbackReasons.push(`ocrGemini-${classifyGeminiError(err)}`);
          log.error('OCR structuring failed', err, { recitation: isRecitationError(err) });
        }
      }

      // 2b. Deterministic local parser — always yields a result from the OCR text.
      //     No model involved, so this is also the only path after RECITATION.
      const local = await timer.stage('local', () => parseRecipeText(ocrText));
      await finish('ocr+local', fallbackReasons);
      return res.status(200).json({
        title: local.title,
        source: 'Photo Upload',
        servings: local.servings,
        prepTime: local.prepTime,
        totalTime: local.totalTime,
        ingredientSections: local.ingredientSections,
        ingredients: local.ingredientSections.flatMap((s) => s.ingredients),
        steps: local.steps,
        extractionMethod: 'ocr+local',
        ocrText: ocrText.slice(0, 15_000),
      });
    }

    // 3. Neither vision nor OCR could read the photo.
    log.info('vision and OCR both failed', { ocrGate: gate.reason });
    await finish('failed', fallbackReasons);
    if (visionError) return sendGeminiError(res, visionError);
    return res.status(422).json({
      error: 'Could not read the recipe from that photo. Try a clearer, well-lit photo of just the ingredients and steps, or enter it manually.',
    });
  }

  // URL path — mirrors the photo ladder: an AI pass first, then a deterministic
  // fallback (the page's own JSON-LD recipe data), then a tracked failure. So a
  // Gemini outage or RECITATION no longer hard-fails a page that publishes
  // structured data. A RECITATION block is never retried with Gemini.
  let coverImage = '';
  let html = '';
  let pageText: string;
  // A failed fetch ends here, counted like any other failure. A site that
  // times out or turns us away gets a message pointing at Photo and Manual:
  // the link is fine, the site just blocks automatic imports.
  const failFetch = async (failure: FetchFailure) => {
    await finish('failed', [failure.reason]);
    return failure.kind === 'blocked'
      ? res.status(502).json({ error: BLOCKED_SITE_MESSAGE })
      : res.status(400).json({ error: BAD_URL_MESSAGE });
  };
  try {
    // safeFetchText refuses private/internal addresses (on every redirect hop)
    // and caps the body, so a user-supplied URL can't probe internal services.
    const resp = await safeFetchText(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BistroBot/1.0)' },
      timeoutMs: 5000,
    });
    if (resp.status < 200 || resp.status >= 300) {
      log.error('URL fetch failed', undefined, { status: resp.status });
      return failFetch(classifyFetchStatus(resp.status));
    }
    if (!resp.contentType.includes('text/html')) {
      await finish('failed', ['urlFetch-not-html']);
      return res.status(400).json({ error: 'URL does not point to an HTML page' });
    }
    html = resp.text;
    coverImage = extractPageImage(html, resp.url);
    pageText = stripHtml(html);
  } catch (err) {
    log.error('URL fetch failed', err);
    return failFetch(classifyFetchError(err));
  }

  const hostname = new URL(url).hostname.replace('www.', '');
  log.info('url fetched', { host: hostname, textLength: pageText.length });
  const withCover = (payload: Record<string, unknown>) => ({
    ...payload,
    ...(coverImage && { coverImage }),
  });

  // 1. Deterministic first: the page's own JSON-LD recipe data — the site's
  //    machine-readable recipe, so it's exact to source, free, instant, and
  //    RECITATION-proof. Most recipe sites publish it.
  const ld = findJsonLdRecipe(html);
  const structured = ld ? jsonLdToRecipe(ld, hostname, html) : null;
  // Only short-circuit on structured data that actually carries a method. Some
  // pages publish a JSON-LD Recipe with ingredients but an empty or unreadable
  // recipeInstructions, which would return a recipe with no steps ("missing
  // method"). When that happens, fall through to Gemini to recover the method —
  // but keep the partial structured recipe as a last resort so we never lose the
  // ingredients we already have.
  const structuredHasSteps =
    Array.isArray(structured?.steps) && (structured!.steps as unknown[]).length > 0;
  const returnStructured = async (fallbackReason: string) => {
    await finish('url+structured', [fallbackReason]);
    return res.status(200).json({ ...withCover(buildRecipePayload(structured!, hostname)), extractionMethod: 'url+structured' });
  };
  if (structured && structuredHasSteps) {
    await finish('url+structured');
    return res.status(200).json({ ...withCover(buildRecipePayload(structured, hostname)), extractionMethod: 'url+structured' });
  }

  // 2. No usable structured data (or it was missing its method) — let Gemini
  //    structure the page text.
  try {
    const rawText = await callGeminiWithRetry(
      genAI,
      [`The following is text extracted from ${hostname}.\n\n${pageText}\n\n${USER_PROMPT}`],
      SYSTEM_PROMPT,
      remainingMs,
      log,
    );
    const data = parseRecipeJson(rawText);
    if (data) {
      await finish('url+gemini');
      return res.status(200).json({ ...withCover(buildRecipePayload(data, hostname)), extractionMethod: 'url+gemini' });
    }
    log.error('URL structuring: JSON parse failure', undefined, { outputLength: rawText.length, parseError: jsonParseError(rawText) });
  } catch (err) {
    log.error('URL Gemini failed', err);
    const reason = `urlGemini-${classifyGeminiError(err)}`;
    // Partial JSON-LD (ingredients but no method) still beats a hard failure.
    if (structured) return returnStructured(reason);
    await finish('failed', [reason]);
    return sendGeminiError(res, err);
  }

  // 3. Gemini returned nothing usable. If we salvaged partial structured data
  //    earlier, return that; otherwise it's a tracked failure.
  if (structured) return returnStructured('urlGemini-bad-json');
  log.info('url extraction failed (no JSON-LD, Gemini unparseable)');
  await finish('failed', ['urlGemini-bad-json']);
  return res.status(422).json({
    error: 'Could not extract the recipe from that page. Try a different URL or enter it manually.',
  });
}
