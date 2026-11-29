// OCR cache for the eval (`npm run eval:ocr -- --cache <file>`).
//
// Tesseract is the slow part of an eval run. The column reflow and the parser
// are pure functions of what it returns, so one run can store each photo's
// lines (word boxes) and text, and later runs re-score in seconds.
//
// An entry is reused only when its key matches: a hash of the image bytes, the
// preprocessing variant and CACHE_VERSION. Changing a photo or a preprocessing
// option re-runs Tesseract for that photo. Changes to the OCR engine itself
// (Tesseract settings, fraction recovery) are not detected: bump CACHE_VERSION
// or delete the file.
//
// The file holds OCR text from the owner's corpus, so it stays local
// (`ocr-cache*.json` and `eval-out/` are gitignored).

import { createHash } from 'node:crypto';
import path from 'node:path';
import { reflowColumns, type Line } from '../../api/_utils/columnReflow';

/** Bump when api/_utils/ocr.ts changes what Tesseract's output looks like. */
export const CACHE_VERSION = 1;

/** What Tesseract produced for one photo: everything the eval needs before reflow. */
export interface CachedOcr {
  rawText: string;
  flatText: string;
  lines: Line[];
  confidence: number;
  fractionsRecovered?: number;
}

export interface CacheEntry {
  key: string;
  ocr: CachedOcr;
}

export interface OcrCache {
  version: number;
  entries: Record<string, CacheEntry>;
}

export function emptyCache(): OcrCache {
  return { version: CACHE_VERSION, entries: {} };
}

/** JSON with object keys sorted, so `{a, b}` and `{b, a}` hash the same. */
function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(',')}}`;
}

/** Key for one photo: image content, preprocessing variant and cache version. */
export function cacheKey(image: Buffer | Uint8Array, variant: object): string {
  return createHash('sha256')
    .update(`v${CACHE_VERSION}\n`)
    .update(stableJson(variant))
    .update('\n')
    .update(image)
    .digest('hex');
}

function isEntry(value: unknown): value is CacheEntry {
  if (!value || typeof value !== 'object') return false;
  const { key, ocr } = value as Partial<CacheEntry>;
  return (
    typeof key === 'string' &&
    !!ocr &&
    typeof ocr.rawText === 'string' &&
    typeof ocr.flatText === 'string' &&
    typeof ocr.confidence === 'number' &&
    Array.isArray(ocr.lines) &&
    ocr.lines.every((l) => l && Array.isArray(l.words) && typeof l.yTop === 'number' && typeof l.yBottom === 'number')
  );
}

/**
 * Parses a cache file. A missing, corrupt or older-version file gives an empty
 * cache; malformed entries are dropped, so they count as misses.
 */
export function parseCache(text: string | undefined): OcrCache {
  if (!text) return emptyCache();
  try {
    const data = JSON.parse(text) as Partial<OcrCache>;
    if (data.version !== CACHE_VERSION || !data.entries || typeof data.entries !== 'object') return emptyCache();
    const cache = emptyCache();
    for (const [id, entry] of Object.entries(data.entries)) {
      if (isEntry(entry)) store(cache, id, entry.key, entry.ocr);
    }
    return cache;
  } catch {
    return emptyCache();
  }
}

/**
 * True when a cache file at `file` won't be committed: outside the repo, under
 * eval-out/, or named ocr-cache*.json (both gitignored).
 */
export function isSafeCachePath(file: string, repoRoot: string): boolean {
  const rel = path.relative(path.resolve(repoRoot), path.resolve(file));
  if (rel.startsWith('..') || path.isAbsolute(rel)) return true;
  if (rel.split(path.sep)[0] === 'eval-out') return true;
  return /^ocr-cache.*\.json$/.test(path.basename(rel));
}

/** The cached OCR for a photo, or undefined when it is missing or stale. */
export function lookup(cache: OcrCache, id: string, key: string): CachedOcr | undefined {
  const entry = Object.hasOwn(cache.entries, id) ? cache.entries[id] : undefined;
  return entry?.key === key ? entry.ocr : undefined;
}

export function store(cache: OcrCache, id: string, key: string, ocr: CachedOcr): void {
  // defineProperty, so an id such as "__proto__" is stored as a plain entry
  Object.defineProperty(cache.entries, id, { value: { key, ocr }, enumerable: true, writable: true, configurable: true });
}

/** Rebuilds the eval's OCR result from a cached entry, re-running the column reflow. */
export function fromCached(ocr: CachedOcr): {
  text: string;
  rawText: string;
  confidence: number;
  columnsReflowed: boolean;
  fractionsRecovered?: number;
} {
  const reflowed = reflowColumns(ocr.lines);
  return {
    text: reflowed ?? ocr.flatText,
    rawText: ocr.rawText,
    confidence: ocr.confidence,
    columnsReflowed: reflowed !== null,
    ...(ocr.fractionsRecovered !== undefined && { fractionsRecovered: ocr.fractionsRecovered }),
  };
}
