import { describe, expect, it } from 'vitest';
import { safePageCount } from './recipePages';

describe('safePageCount', () => {
  it('keeps a real page count', () => {
    expect(safePageCount(1)).toBe(1);
    expect(safePageCount(3)).toBe(3);
    expect(safePageCount(4)).toBe(4);
  });

  it('treats missing or junk values as one page and caps hostile ones at 4', () => {
    expect(safePageCount(undefined)).toBe(1);
    expect(safePageCount('lots')).toBe(1);
    expect(safePageCount(-5)).toBe(1);
    expect(safePageCount(2.7)).toBe(2);
    expect(safePageCount(1e9)).toBe(4);
    expect(safePageCount(Infinity)).toBe(1);
  });
});
