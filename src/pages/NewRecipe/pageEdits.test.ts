import { describe, expect, it } from 'vitest';
import { movePage, replacePage } from './pageEdits';

const pages = ['a', 'b', 'c'].map((id) => ({ id, dataUrl: `url-${id}` }));
const ids = (p: { id: string }[]) => p.map((x) => x.id);

describe('movePage', () => {
  it('moves a page one place earlier or later', () => {
    expect(ids(movePage(pages, 'c', -1))).toEqual(['a', 'c', 'b']);
    expect(ids(movePage(pages, 'a', 1))).toEqual(['b', 'a', 'c']);
  });

  it('leaves the list alone past either end or for an unknown page', () => {
    expect(movePage(pages, 'a', -1)).toBe(pages);
    expect(movePage(pages, 'c', 1)).toBe(pages);
    expect(movePage(pages, 'zz', 1)).toBe(pages);
  });

  it('does not change the list it was given', () => {
    movePage(pages, 'b', 1);
    expect(ids(pages)).toEqual(['a', 'b', 'c']);
  });
});

describe('replacePage', () => {
  it('swaps the photo of one page only, keeping its id and place', () => {
    const next = replacePage(pages, 'b', 'cropped');
    expect(next).toEqual([pages[0], { id: 'b', dataUrl: 'cropped' }, pages[2]]);
  });
});
