import type { PublicRecipe } from '../types';

// Public recipe links, as anyone without an account sees them (ADR 0028).
// Imported by the public page, so it must never import Firebase or the store:
// a visitor's browser makes one plain request to /api/public-recipe.

/** The link to share. */
export const publicLinkUrl = (token: string, origin = window.location.origin): string =>
  `${origin}/r/${token}`;

/** The token in a /r/<token> path, or null. */
export function publicTokenOf(pathname: string): string | null {
  const m = /^\/r\/([A-Za-z0-9_-]{1,64})\/?$/.exec(pathname);
  return m ? m[1] : null;
}

export type PublicRecipeResult =
  | { status: 'ok'; recipe: PublicRecipe }
  | { status: 'not-found' }
  | { status: 'offline' }
  | { status: 'error' };

const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');

function asPublicRecipe(v: unknown): PublicRecipe | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Partial<PublicRecipe>;
  if (typeof r.title !== 'string' || !Array.isArray(r.ingredients) || !isStringList(r.steps)) return null;
  return {
    title: r.title,
    source: typeof r.source === 'string' ? r.source : '',
    sourceUrl: typeof r.sourceUrl === 'string' && /^https?:\/\//i.test(r.sourceUrl) ? r.sourceUrl : undefined,
    coverImage: typeof r.coverImage === 'string' && /^(https?:\/\/|data:image\/)/i.test(r.coverImage) ? r.coverImage : undefined,
    originalImage: typeof r.originalImage === 'string' && r.originalImage.startsWith('data:image/') ? r.originalImage : undefined,
    pageCount: Number.isInteger(r.pageCount) && r.pageCount! > 1 && r.pageCount! < 10 ? r.pageCount : undefined,
    servings: typeof r.servings === 'number' ? r.servings : 0,
    prepTime: typeof r.prepTime === 'string' ? r.prepTime : '',
    totalTime: typeof r.totalTime === 'string' ? r.totalTime : '',
    ingredients: r.ingredients,
    ingredientSections: Array.isArray(r.ingredientSections) ? r.ingredientSections : undefined,
    steps: r.steps,
  };
}

/** Loads a public recipe. Never throws: every outcome is a status the page can show. */
export async function fetchPublicRecipe(token: string): Promise<PublicRecipeResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { status: 'offline' };
  let res: Response;
  try {
    res = await fetch(`/api/public-recipe?token=${encodeURIComponent(token)}`);
  } catch {
    return { status: 'offline' };
  }
  if (res.status === 404) return { status: 'not-found' };
  if (!res.ok) return { status: 'error' };
  const body = (await res.json().catch(() => null)) as { recipe?: unknown } | null;
  const recipe = asPublicRecipe(body?.recipe);
  return recipe ? { status: 'ok', recipe } : { status: 'error' };
}

/** One page of the original photo: null when there isn't one, undefined when it couldn't be fetched. */
async function fetchPublicPage(token: string, n: number): Promise<string | null | undefined> {
  try {
    const res = await fetch(`/api/public-recipe?token=${encodeURIComponent(token)}&page=${n}`);
    if (res.status === 404) return null;
    if (!res.ok) return undefined;
    const { page } = (await res.json()) as { page?: unknown };
    return typeof page === 'string' && page.startsWith('data:image/') ? page : null;
  } catch {
    return undefined;
  }
}

/** Pages 2..pageCount of a shared recipe's original photo, in order. Never throws. */
export const fetchPublicPages = (token: string, pageCount = 1): Promise<(string | null | undefined)[]> =>
  Promise.all(Array.from({ length: Math.max(0, pageCount - 1) }, (_, i) => fetchPublicPage(token, i + 2)));
