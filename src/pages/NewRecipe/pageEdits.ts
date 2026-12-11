import type { PhotoPage } from './PageList';

/**
 * Moves a page one place earlier (-1) or later (+1). The order of `pages` is
 * the page numbering and the order the pages are sent to be read. A move past
 * either end leaves the list as it was.
 */
export function movePage(pages: PhotoPage[], id: string, by: -1 | 1): PhotoPage[] {
  const from = pages.findIndex((p) => p.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= pages.length) return pages;
  const next = [...pages];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Swaps in a re-cropped photo for one page, keeping its place and identity. */
export function replacePage(pages: PhotoPage[], id: string, dataUrl: string): PhotoPage[] {
  return pages.map((p) => (p.id === id ? { ...p, dataUrl } : p));
}
