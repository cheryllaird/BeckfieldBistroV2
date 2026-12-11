import { MAX_PAGES } from './recipeExtraction';

/**
 * A recipe's photo page count, made safe to loop over: `pageCount` is a field
 * any bistro member can write, so it is clamped to 1..MAX_PAGES (ADR 0026).
 */
export function safePageCount(pageCount: unknown): number {
  const n = Math.floor(Number(pageCount));
  return Number.isFinite(n) ? Math.min(MAX_PAGES, Math.max(1, n)) : 1;
}
