import { describe, expect, it } from 'vitest';
import { formatPageTiming, percentile, summariseTimings } from './timing';

describe('percentile', () => {
  it('takes the nearest rank, whatever the order', () => {
    const values = [10, 1, 9, 2, 8, 3, 7, 4, 6, 5];
    expect(percentile(values, 50)).toBe(5);
    expect(percentile(values, 90)).toBe(9);
    expect(percentile([7], 90)).toBe(7);
  });

  it('is null for no values', () => {
    expect(percentile([], 50)).toBeNull();
  });
});

describe('summariseTimings', () => {
  it('summarises cold and warm pages separately', () => {
    expect(summariseTimings([
      { ms: 6240, cold: true },
      { ms: 2000, cold: false },
      { ms: 3000, cold: false },
      { ms: 4000, cold: false },
    ])).toEqual([
      'OCR per page, cold: 1 page, median 6.2 s, p90 6.2 s, max 6.2 s',
      'OCR per page, warm: 3 pages, median 3.0 s, p90 4.0 s, max 4.0 s',
    ]);
  });

  it('says so when every photo came from the cache', () => {
    expect(summariseTimings([])).toEqual(['OCR per page, cold: no pages timed', 'OCR per page, warm: no pages timed']);
  });
});

describe('formatPageTiming', () => {
  it('gives seconds and the worker state', () => {
    expect(formatPageTiming({ ms: 5012, cold: true })).toBe('5.0 s cold');
    expect(formatPageTiming({ ms: 1960, cold: false })).toBe('2.0 s warm');
  });
});
