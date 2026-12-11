import type { User } from 'firebase/auth';
import { auth } from './firebase';
import { authedFetch, NetworkError } from './apiClient';
import { reportError } from './errorReporting';
import type { Recipe } from '../types';

export class RecipeExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecipeExtractionError';
  }
}

/** The API's recipe payload: recipe fields plus which extraction route produced them. */
export type ExtractedRecipe = Partial<Recipe> & { extractionMethod?: string };

export const CONNECTION_LOST_MESSAGE =
  'Connection lost while reading the recipe. Check your signal and try again.';

/** Matches the server's 503 message (`api/extract-recipe.ts`). */
export const GEMINI_BUSY_MESSAGE =
  'Gemini is experiencing high demand right now. Please try again in a moment.';

/** Most photos one recipe import can send (matches `MAX_PAGES` in `api/_utils/photoInput.ts`). */
export const MAX_PAGES = 4;
export const TOO_MANY_PAGES_MESSAGE = 'Up to 4 pages';
export const TOO_MUCH_TO_SEND_MESSAGE = 'Too much to send at once; remove a page';

// Vercel refuses request bodies over 4.5 MB and the endpoint's own limit is
// 4mb, so all pages together stay under this (JSON body, in characters).
export const MAX_BODY_CHARS = 3_800_000;

/** Our endpoint's error message: `{ error: string }`. Anything else isn't ours. */
function readServerMessage(body: unknown): string | undefined {
  const error = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof error === 'string' && error.trim() ? error : undefined;
}

// Vercel names its own errors (FUNCTION_INVOCATION_FAILED, …) in a header and,
// for JSON, in `error.code`. Only a code-shaped value is reported, never text.
const PLATFORM_CODE = /^[A-Z0-9_]{1,64}$/;
function platformCode(response: Response, body: unknown): string {
  const error = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
  const bodyCode = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  const candidates = [response.headers?.get?.('x-vercel-error'), typeof bodyCode === 'string' ? bodyCode : undefined];
  const code = candidates.find((c): c is string => typeof c === 'string' && PLATFORM_CODE.test(c));
  return code ? ` (${code})` : '';
}

/**
 * POSTs to /api/extract-recipe and returns the parsed recipe. A request or
 * response body that fails because the connection dropped (authedFetch's
 * NetworkError, or a TypeError while reading the body) says so, instead of
 * falling through to a generic message that blames the API key.
 */
async function postExtraction(user: User, body: Record<string, unknown>): Promise<ExtractedRecipe> {
  let response: Response;
  try {
    response = await authedFetch(user, '/api/extract-recipe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (e instanceof NetworkError || e instanceof TypeError) throw new RecipeExtractionError(CONNECTION_LOST_MESSAGE);
    throw e;
  }

  // The platform refuses an oversized body before our code runs, with a
  // non-JSON page; the endpoint's own limit answers 413 too.
  if (response.status === 413) throw new RecipeExtractionError(TOO_MUCH_TO_SEND_MESSAGE);

  if (!response.ok) {
    const errBody: unknown = await response.json().catch(() => undefined);
    const serverMessage = readServerMessage(errBody);
    if (serverMessage !== undefined) throw new RecipeExtractionError(serverMessage);
    // No message of ours: the platform answered before or instead of the
    // endpoint, and its body can hold `error` as an object (shown as
    // "[object Object]" before). Report the status and the platform's error
    // code so the logs show what happened.
    void reportError(new Error(`extract-recipe answered ${response.status}${platformCode(response, errBody)}`), 'extract.request');
    // A 504 is the platform cutting the request off at its time limit. That
    // only happens when Gemini is slow (#275).
    const fallback = response.status === 504 ? GEMINI_BUSY_MESSAGE : "Couldn't read a recipe. Try again, or add it manually.";
    throw new RecipeExtractionError(fallback);
  }

  try {
    return (await response.json()) as ExtractedRecipe;
  } catch (e) {
    if (e instanceof TypeError) throw new RecipeExtractionError(CONNECTION_LOST_MESSAGE);
    throw e;
  }
}

// Default max dimension — keeps cover images small enough to store as data
// URLs inside Firestore docs (1 MiB cap). The OCR extraction path overrides
// this with a higher resolution since OCR accuracy improves with pixel density.
const MAX_DIMENSION = 1568;

// Archival copy of the photo the recipe text was read from. Kept alongside the
// cover image, so it is deliberately smaller/leaner than the cover: two data
// URLs have to share one Firestore doc's 1 MiB budget. Still comfortably
// legible for a cookbook page when opened full-screen.
export const ORIGINAL_IMAGE_RESIZE: ResizeOptions = { maxDimension: 1200, quality: 0.72 };

interface ResizeOptions {
  maxDimension?: number;
  quality?: number;
}

/**
 * Resizes an image DataURL using a canvas so the longest side is at most
 * maxDimension pixels (default 1568). Returns a JPEG DataURL (default quality 0.85).
 */
export function resizeImage(
  dataUrl: string,
  { maxDimension = MAX_DIMENSION, quality = 0.85 }: ResizeOptions = {}
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;
      const scale = Math.min(1, maxDimension / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return reject(new Error('Canvas not available'));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

function parseDataUrl(dataUrl: string): { base64: string; mediaType: string } {
  const [header, base64] = dataUrl.split(',');
  const mediaType = header.replace('data:', '').replace(';base64', '');
  return { base64, mediaType };
}

export type ImageExtractionStage = 'preparing' | 'reading';

// Upload sizes for extraction. One page keeps the full 2048px/q0.9 that OCR
// reads best (≲2.7 MB as base64). Several pages are 1600px/q0.8 each so a set
// fits the body limit. If a set is still too big it is re-compressed once.
const SINGLE_PAGE_RESIZE: ResizeOptions = { maxDimension: 2048, quality: 0.9 };
const MULTI_PAGE_RESIZE: ResizeOptions = { maxDimension: 1600, quality: 0.8 };
const RECOMPRESS_RESIZE: ResizeOptions = { maxDimension: 1280, quality: 0.7 };

async function buildImagesBody(dataUrls: string[], options: ResizeOptions) {
  const resized = await Promise.all(dataUrls.map((d) => resizeImage(d, options)));
  const body = { images: resized.map(parseDataUrl) };
  return { body, size: JSON.stringify(body).length };
}

/**
 * Reads one recipe from 1 to 4 photos (consecutive pages, in this order) with
 * a single request. Throws `TOO_MANY_PAGES_MESSAGE` for more than 4, and
 * `TOO_MUCH_TO_SEND_MESSAGE` when the pages won't fit even re-compressed.
 */
export async function extractRecipeFromImages(
  dataUrls: string[],
  hasApiKey: boolean,
  onStage?: (stage: ImageExtractionStage) => void
): Promise<ExtractedRecipe> {
  if (!auth?.currentUser) {
    throw new RecipeExtractionError('You must be signed in to extract recipes from photos.');
  }
  if (!hasApiKey) {
    throw new RecipeExtractionError('Add your Gemini API key in Settings to extract recipes.');
  }
  if (dataUrls.length > MAX_PAGES) throw new RecipeExtractionError(TOO_MANY_PAGES_MESSAGE);
  if (dataUrls.length === 0) throw new RecipeExtractionError('Add a recipe photo first.');

  onStage?.('preparing');
  const t0 = performance.now();
  let prepared = await buildImagesBody(dataUrls, dataUrls.length === 1 ? SINGLE_PAGE_RESIZE : MULTI_PAGE_RESIZE);
  if (prepared.size > MAX_BODY_CHARS) prepared = await buildImagesBody(dataUrls, RECOMPRESS_RESIZE);
  if (prepared.size > MAX_BODY_CHARS) throw new RecipeExtractionError(TOO_MUCH_TO_SEND_MESSAGE);
  const t1 = performance.now();

  onStage?.('reading');
  const recipe = await postExtraction(auth.currentUser, prepared.body);
  // Debug timing only: printed to the console, never sent anywhere.
  console.debug(
    `extract timing: resize=${Math.round(t1 - t0)}ms request=${Math.round(performance.now() - t1)}ms`,
  );
  return recipe;
}

export async function extractRecipeFromUrl(
  url: string,
  hasApiKey: boolean
): Promise<ExtractedRecipe> {
  if (!auth?.currentUser) {
    throw new RecipeExtractionError('You must be signed in to extract recipes from URLs.');
  }
  if (!hasApiKey) {
    throw new RecipeExtractionError('Add your Gemini API key in Settings to extract recipes.');
  }

  return postExtraction(auth.currentUser, { url });
}
