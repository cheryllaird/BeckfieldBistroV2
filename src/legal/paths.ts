// The legal pages' paths, apart from their text (pages.ts) so App.tsx can route
// them without loading it.

export type LegalPath = '/terms' | '/privacy' | '/copyright';
const PATHS: LegalPath[] = ['/terms', '/privacy', '/copyright'];

export function legalPathOf(pathname: string): LegalPath | null {
  const path = pathname.replace(/\/+$/, '');
  return PATHS.find((p) => p === path) ?? null;
}
