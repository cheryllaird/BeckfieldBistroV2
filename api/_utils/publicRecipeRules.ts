// Pure rules for api/public-recipe.ts, kept free of Firebase so they can be
// unit-tested (ADR 0028). A public link serves a frozen copy of one recipe to
// anyone who has the link, without signing in, so the copy is rebuilt from an
// allow-list twice: once when it is stored, and again when it is served.

import { randomBytes } from 'node:crypto';
import { IMAGE_DATA_URL, sanitizeRecipe, type Ingredient } from './shareRules.js';

/** What anyone with the link sees. Never the sharer's name, email or uid, nor the original photo. */
export interface PublicRecipe {
  title: string;
  source: string;
  sourceUrl?: string;
  /** Only an image stored in the recipe itself, never one hotlinked from another site. */
  coverImage?: string;
  servings: number;
  prepTime: string;
  totalTime: string;
  ingredients: Ingredient[];
  ingredientSections?: { title: string; ingredients: Ingredient[] }[];
  steps: string[];
}

/** publicRecipes/{token}. Only api/ reads it: clients are denied by firestore.rules. */
export interface PublicRecipeDoc {
  /** Who made the link, so account deletion can remove it (ADR 0011). Never served. */
  fromUid: string;
  bistroId: string;
  recipeId: string;
  createdAt: string;
  recipe: PublicRecipe;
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

/** Builds the public copy, keeping only allow-listed fields. Throws `Invalid` on bad input. */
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
  if (r.coverImage && IMAGE_DATA_URL.test(r.coverImage)) out.coverImage = r.coverImage;
  return out;
}

/** The response body for a stored copy, rebuilt so nothing outside the allow-list is ever served. */
export function publicView(doc: unknown): PublicRecipe | null {
  if (!doc || typeof doc !== 'object') return null;
  try {
    return buildPublicRecipe((doc as { recipe?: unknown }).recipe);
  } catch {
    return null;
  }
}

/** The caller key for the GET rate limit: the client's IP as Vercel reports it. */
export function callerIp(forwardedFor: string | string[] | undefined): string {
  const raw = Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor;
  return raw?.split(',')[0]?.trim() || 'unknown';
}
