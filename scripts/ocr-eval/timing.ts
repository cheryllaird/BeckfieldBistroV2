// Per-page OCR durations for the eval (`npm run eval:ocr`), for tuning the
// photo time budget in api/extract-recipe.ts. A page is timed the way
// production spends the budget on it: preprocessing plus the Tesseract read.

/** How long one page took, and whether the OCR worker had to start up for it. */
export interface PageTiming {
  ms: number;
  cold: boolean;
}

/** Nearest-rank percentile (p in 0-100), or null for no values. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function formatPageTiming(t: PageTiming): string {
  return `${seconds(t.ms)} ${t.cold ? 'cold' : 'warm'}`;
}

/** One summary line each for cold and warm pages. Cached photos have no timing and aren't counted. */
export function summariseTimings(timings: PageTiming[]): string[] {
  return [true, false].map((cold) => {
    const label = `OCR per page, ${cold ? 'cold' : 'warm'}:`;
    const ms = timings.filter((t) => t.cold === cold).map((t) => t.ms);
    const median = percentile(ms, 50);
    const p90 = percentile(ms, 90);
    if (median === null || p90 === null) return `${label} no pages timed`;
    return `${label} ${ms.length} page${ms.length === 1 ? '' : 's'}, median ${seconds(median)}, p90 ${seconds(p90)}, max ${seconds(Math.max(...ms))}`;
  });
}
