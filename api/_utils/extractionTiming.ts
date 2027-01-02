// Stage timing for api/extract-recipe.ts. Pure and dependency-free so it is
// easy to test. It records how long each stage of one request took, formats a
// single log line from an allow-list of fields, and maps the total to a coarse
// bucket for the aggregate counters in analytics/extractionStats*.
//
// Nothing here ever sees a uid, API key, image, OCR text or model output: only
// stage names, durations, a model name, an attempt count and cold/warm flags.

type StageName =
  | 'auth'
  | 'profile'
  | 'vision'
  | 'ocrPreprocess'
  | 'ocr'
  | 'ocrGemini'
  | 'local'
  | 'analytics';

export type DurationBucket = 'lt5s' | '5to10s' | '10to20s' | '20to40s' | '40sPlus';

/** Edges sit on the budget constants in api/extract-recipe.ts (6, 10 and 15 s). */
export type OcrPageBucket = 'lt2s' | '2to4s' | '4to6s' | '6to10s' | '10to15s' | '15sPlus';

/** `cutOff` is a page abandoned when the request ran out of time, so it would have taken longer. */
export type OcrPageState = 'cold' | 'warm' | 'cutOff';

/** One page's OCR: preprocessing plus the read, including any wait for the worker. */
export interface OcrPageTiming {
  state: OcrPageState;
  ms: number;
}

export interface GeminiCallInfo {
  model: string;
  attempts: number;
}

type GeminiStage = 'vision' | 'ocrGemini';

export interface TimingSnapshot {
  kind: 'photo' | 'url';
  method: string;
  totalMs: number;
  stagesMs: Partial<Record<StageName, number>>;
  gemini: Partial<Record<GeminiStage, GeminiCallInfo>>;
  /** Set only when OCR ran: true when the worker had to start up. */
  ocrCold?: boolean;
  /** One entry per page OCR was run on, in page order. Crashed pages are left out. */
  ocrPages?: OcrPageTiming[];
}

/** Maps a duration to its bucket. 4999 ms is `lt5s`, 5000 ms is `5to10s`. */
export function durationBucket(ms: number): DurationBucket {
  if (ms < 5_000) return 'lt5s';
  if (ms < 10_000) return '5to10s';
  if (ms < 20_000) return '10to20s';
  if (ms < 40_000) return '20to40s';
  return '40sPlus';
}

/** Maps one page's OCR time to its bucket. 5999 ms is `4to6s`, 6000 ms is `6to10s`. */
export function ocrPageBucket(ms: number): OcrPageBucket {
  if (ms < 2_000) return 'lt2s';
  if (ms < 4_000) return '2to4s';
  if (ms < 6_000) return '4to6s';
  if (ms < 10_000) return '6to10s';
  if (ms < 15_000) return '10to15s';
  return '15sPlus';
}

/** How many pages fell in each bucket, by worker state: `{ cold: { '4to6s': 1 } }`. */
export function countOcrPages(pages: OcrPageTiming[]): Partial<Record<OcrPageState, Partial<Record<OcrPageBucket, number>>>> {
  const counts: Partial<Record<OcrPageState, Partial<Record<OcrPageBucket, number>>>> = {};
  for (const { state, ms } of pages) {
    const buckets = (counts[state] ??= {});
    const bucket = ocrPageBucket(ms);
    buckets[bucket] = (buckets[bucket] ?? 0) + 1;
  }
  return counts;
}

export interface Timer {
  /** Runs `fn`, adding its duration to `name` (also when it throws). */
  stage<T>(name: StageName, fn: () => Promise<T> | T): Promise<T>;
  gemini(stage: GeminiStage, info: GeminiCallInfo): void;
  ocrCold(cold: boolean): void;
  ocrPage(state: OcrPageState, ms: number): void;
  elapsed(): number;
  snapshot(kind: 'photo' | 'url', method: string): TimingSnapshot;
}

export function createTimer(now: () => number = Date.now): Timer {
  const start = now();
  const stagesMs: Partial<Record<StageName, number>> = {};
  const gemini: Partial<Record<GeminiStage, GeminiCallInfo>> = {};
  let ocrColdFlag: boolean | undefined;
  const ocrPages: OcrPageTiming[] = [];
  return {
    async stage(name, fn) {
      const t0 = now();
      try {
        return await fn();
      } finally {
        stagesMs[name] = (stagesMs[name] ?? 0) + (now() - t0);
      }
    },
    gemini(stage, info) {
      gemini[stage] = info;
    },
    ocrCold(cold) {
      ocrColdFlag = cold;
    },
    ocrPage(state, ms) {
      ocrPages.push({ state, ms });
    },
    elapsed: () => now() - start,
    snapshot(kind, method) {
      return {
        kind,
        method,
        totalMs: now() - start,
        stagesMs: { ...stagesMs },
        gemini: { ...gemini },
        ocrCold: ocrColdFlag,
        ...(ocrPages.length > 0 && { ocrPages: [...ocrPages] }),
      };
    },
  };
}

const STAGE_ORDER: StageName[] = ['auth', 'profile', 'vision', 'ocrPreprocess', 'ocr', 'ocrGemini', 'local', 'analytics'];
const MODEL_RE = /^[a-z0-9.-]{1,60}$/i;

/**
 * The one log line per request. Built field by field from an allow-list, so
 * nothing else can end up in it.
 */
export function formatTimingLine(s: TimingSnapshot): string {
  const parts = [`kind=${s.kind}`, `method=${s.method}`, `total=${Math.round(s.totalMs)}ms`];
  for (const name of STAGE_ORDER) {
    const ms = s.stagesMs[name];
    if (ms === undefined) continue;
    parts.push(`${name}=${Math.round(ms)}ms`);
    if (name === 'ocr' && s.ocrCold !== undefined) parts.push(`ocrWorker=${s.ocrCold ? 'cold' : 'warm'}`);
    if (name === 'ocr' && s.ocrPages?.length) {
      parts.push(`ocrPages=${s.ocrPages.map((p) => `${p.state}:${Math.round(p.ms)}ms`).join(',')}`);
    }
    if (name === 'vision' || name === 'ocrGemini') {
      const g = s.gemini[name];
      if (g && MODEL_RE.test(g.model)) parts.push(`${name}Model=${g.model}`, `${name}Attempts=${Math.max(0, Math.floor(g.attempts))}`);
    }
  }
  return `extract-recipe: timing ${parts.join(' ')}`;
}
