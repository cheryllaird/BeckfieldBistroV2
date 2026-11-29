import { describe, expect, it } from 'vitest';
import type { Line } from '../../api/_utils/columnReflow';
import { CACHE_VERSION, cacheKey, emptyCache, fromCached, isSafeCachePath, lookup, parseCache, store, type CachedOcr } from './cache';

const image = Buffer.from('jpeg bytes');

function cached(overrides: Partial<CachedOcr> = {}): CachedOcr {
  return {
    rawText: 'Soup\n1% onion',
    flatText: 'Soup\n1½ onion',
    lines: [],
    confidence: 88,
    fractionsRecovered: 1,
    ...overrides,
  };
}

// Two columns side by side on 8 rows, so reflowColumns re-threads them
function twoColumnLines(): Line[] {
  return Array.from({ length: 8 }, (_, i) => ({
    yTop: 40 + i * 30,
    yBottom: 60 + i * 30,
    words: [
      { text: '2', x0: 0, x1: 20 },
      { text: 'tbsp', x0: 25, x1: 60 },
      { text: `oil${i}`, x0: 65, x1: 100 },
      { text: 'Stir', x0: 400, x1: 450 },
      { text: `well${i}`, x0: 455, x1: 500 },
    ],
  }));
}

describe('cacheKey', () => {
  it('is the same for the same image and variant, whatever the key order', () => {
    expect(cacheKey(image, { targetLongest: 2400, threshold: 160 })).toBe(cacheKey(Buffer.from('jpeg bytes'), { threshold: 160, targetLongest: 2400 }));
  });

  it('changes when the image changes', () => {
    expect(cacheKey(image, {})).not.toBe(cacheKey(Buffer.from('jpeg bytez'), {}));
  });

  it('changes when the preprocessing variant changes', () => {
    const base = cacheKey(image, {});
    expect(cacheKey(image, { sharpen: false })).not.toBe(base);
    expect(cacheKey(image, { threshold: 150 })).not.toBe(cacheKey(image, { threshold: 160 }));
  });

  it('ignores options left undefined', () => {
    expect(cacheKey(image, { threshold: undefined })).toBe(cacheKey(image, {}));
  });
});

describe('lookup and store', () => {
  it('returns the entry when the key matches', () => {
    const cache = emptyCache();
    const key = cacheKey(image, {});
    store(cache, 'r1', key, cached());
    expect(lookup(cache, 'r1', key)).toEqual(cached());
  });

  it('misses when the photo or variant changed since it was stored', () => {
    const cache = emptyCache();
    store(cache, 'r1', cacheKey(image, {}), cached());
    expect(lookup(cache, 'r1', cacheKey(Buffer.from('new photo'), {}))).toBeUndefined();
    expect(lookup(cache, 'r1', cacheKey(image, { normalize: false }))).toBeUndefined();
  });

  it('misses for an unknown id, including prototype keys', () => {
    const cache = emptyCache();
    expect(lookup(cache, 'r2', 'k')).toBeUndefined();
    expect(lookup(cache, '__proto__', 'k')).toBeUndefined();
    expect(lookup(cache, 'constructor', 'k')).toBeUndefined();
  });

  it('stores a "__proto__" id as a plain entry', () => {
    const cache = emptyCache();
    store(cache, '__proto__', 'k', cached());
    expect(lookup(cache, '__proto__', 'k')).toEqual(cached());
    expect(parseCache(JSON.stringify(cache)).entries).toHaveProperty(['__proto__']);
  });

  it('overwrites a stale entry', () => {
    const cache = emptyCache();
    store(cache, 'r1', 'old', cached({ confidence: 10 }));
    store(cache, 'r1', 'new', cached({ confidence: 90 }));
    expect(lookup(cache, 'r1', 'old')).toBeUndefined();
    expect(lookup(cache, 'r1', 'new')?.confidence).toBe(90);
  });
});

describe('parseCache', () => {
  it('round-trips a stored cache', () => {
    const cache = emptyCache();
    store(cache, 'r1', 'k', cached());
    expect(parseCache(JSON.stringify(cache))).toEqual(cache);
  });

  it('starts empty for a missing, corrupt or older-version file', () => {
    expect(parseCache(undefined)).toEqual(emptyCache());
    expect(parseCache('{not json')).toEqual(emptyCache());
    expect(parseCache(JSON.stringify({ version: CACHE_VERSION - 1, entries: { r1: { key: 'k', ocr: cached() } } }))).toEqual(emptyCache());
  });
});

describe('parseCache entry checks', () => {
  it('drops malformed entries so they count as misses', () => {
    const file = JSON.stringify({
      version: CACHE_VERSION,
      entries: {
        good: { key: 'k', ocr: cached() },
        noKey: { ocr: cached() },
        badLines: { key: 'k', ocr: { ...cached(), lines: 'nope' } },
        badText: { key: 'k', ocr: { ...cached(), flatText: 3 } },
        nothing: null,
      },
    });
    expect(Object.keys(parseCache(file).entries)).toEqual(['good']);
  });
});

describe('isSafeCachePath', () => {
  const root = '/repo';
  it('accepts gitignored or out-of-repo paths', () => {
    expect(isSafeCachePath('/repo/eval-out/ocr-cache.json', root)).toBe(true);
    expect(isSafeCachePath('/repo/eval-out/any.json', root)).toBe(true);
    expect(isSafeCachePath('/repo/ocr-cache.json', root)).toBe(true);
    expect(isSafeCachePath('/repo/tmp/ocr-cache-2400.json', root)).toBe(true);
    expect(isSafeCachePath('/elsewhere/cache.json', root)).toBe(true);
  });

  it('refuses repo paths git would track', () => {
    expect(isSafeCachePath('/repo/cache.json', root)).toBe(false);
    expect(isSafeCachePath('/repo/scripts/ocr.json', root)).toBe(false);
  });
});

describe('fromCached', () => {
  it('uses the flat text when there are no columns', () => {
    const result = fromCached(cached());
    expect(result).toEqual({ text: 'Soup\n1½ onion', rawText: 'Soup\n1% onion', confidence: 88, columnsReflowed: false, fractionsRecovered: 1 });
  });

  it('re-runs the column reflow on the cached lines', () => {
    const result = fromCached(cached({ lines: twoColumnLines(), flatText: 'across the columns' }));
    expect(result.columnsReflowed).toBe(true);
    expect(result.text.split('\n\n')[0]).toBe(Array.from({ length: 8 }, (_, i) => `2 tbsp oil${i}`).join('\n'));
  });
});
