// Pure rules for api/public-recipe.ts, kept free of Firebase so they can be
// unit-tested (ADR 0028). A public link shows one recipe, as it is now, to
// anyone who has the link, without signing in, so what is served is always
// rebuilt from an allow-list.

import { randomBytes } from 'node:crypto';
import { sanitizeRecipe, type Ingredient } from './shareRules.js';

/** What anyone with the link sees. Never the sharer's name, email or uid, nor photos of the original page. */
export interface PublicRecipe {
  title: string;
  source: string;
  sourceUrl?: string;
  /** A stored image or a link to one on another site. */
  coverImage?: string;
  servings: number;
  prepTime: string;
  totalTime: string;
  ingredients: Ingredient[];
  ingredientSections?: { title: string; ingredients: Ingredient[] }[];
  steps: string[];
}

/**
 * The recipe fields read to serve a link: what it shows, plus what decides
 * whether the cover may be shown. Not `originalImage`, a large photo:
 * loadPublicRecipe checks for one only when the answer depends on it.
 */
export const PUBLIC_SOURCE_FIELDS = [
  'title', 'source', 'sourceUrl', 'coverImage', 'servings', 'prepTime', 'totalTime',
  'ingredients', 'ingredientSections', 'steps', 'coverReplaced', 'importMeta',
];

/** publicRecipes/{token}. Only api/ reads it: clients are denied by firestore.rules. */
export interface PublicRecipeDoc {
  /** Who made the link, so account deletion can remove it (ADR 0011). Never served. */
  fromUid: string;
  bistroId: string;
  recipeId: string;
  createdAt: string;
}

/** GETs per caller per window, per function instance (best-effort, like /api/track). */
export const PUBLIC_GET_LIMIT = 60;
export const PUBLIC_GET_WINDOW_MS = 60_000;

const TOKEN_BYTES = 24; // 192 bits
const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export const newPublicToken = (): string => randomBytes(TOKEN_BYTES).toString('base64url');

export const isPublicToken = (value: unknown): value is string =>
  typeof value === 'string' && TOKEN_RE.test(value);

/** A Firestore doc id as the app makes them; anything else is refused before it reaches a path. */
export const isDocId = (value: unknown): value is string =>
  typeof value === 'string' && ID_RE.test(value);

/**
 * Whether the cover may be the photo of the page the recipe was read from. A
 * photo import starts with that as its cover, and those made before August 2026
 * kept no `originalImage` to tell them by. So an uploaded cover counts as the
 * page unless the user picked it (`coverReplaced`) or the recipe is known not
 * to be a photo import: added by URL or by hand, with no page photo kept. (One
 * kept there means a photo import came first and may have left its cover.) A cover linked from a website is never the page photo.
 * Keep in step with `coverMayBePagePhoto` in src/lib/publicRecipe.ts.
 */
function coverMayBePagePhoto(r: { coverImage?: unknown; coverReplaced?: unknown; importMeta?: unknown; originalImage?: unknown }): boolean {
  if (typeof r.coverImage !== 'string' || !r.coverImage.startsWith('data:') || r.coverReplaced === true) return false;
  const method = (r.importMeta as { method?: unknown } | null | undefined)?.method;
  return !!r.originalImage || (method !== 'url' && method !== 'manual');
}

/** Builds what the link shows, keeping only allow-listed fields. Throws `Invalid` on bad input. */
export function buildPublicRecipe(stored: unknown): PublicRecipe {
  const r = sanitizeRecipe(stored);
  const out: PublicRecipe = {
    title: r.title,
    source: r.source,
    servings: r.servings,
    prepTime: r.prepTime,
    totalTime: r.totalTime,
    ingredients: r.ingredients,
    steps: r.steps,
  };
  if (r.ingredientSections) out.ingredientSections = r.ingredientSections;
  if (r.sourceUrl) out.sourceUrl = r.sourceUrl;
  if (r.coverImage && !coverMayBePagePhoto(stored as Record<string, unknown>)) out.coverImage = r.coverImage;
  return out;
}

/** The response body for a stored recipe, or null when it can't be shown. */
export function publicView(stored: unknown): PublicRecipe | null {
  try {
    return buildPublicRecipe(stored);
  } catch {
    return null;
  }
}

/**
 * The caller key for the GET rate limit: the client's IP as Vercel reports it.
 * IPv6 is cut to its /64, since one connection can use every address in that.
 */
export function callerIp(forwardedFor: string | string[] | undefined): string {
  const raw = Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor;
  const ip = raw?.split(',')[0]?.trim().toLowerCase() || 'unknown';
  if (!ip.includes(':')) return ip;
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1); // IPv4 written as IPv6
  const [head, tail] = ip.split('::').map((half) => (half ? half.split(':') : []));
  const groups = tail ? [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
