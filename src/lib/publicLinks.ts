import { auth } from './firebase';
import { authedFetch } from './apiClient';

// The signed-in side of public recipe links (ADR 0028): a bistro member makes
// or stops a recipe's link through /api/public-recipe.

export type PublicLinkResult = { token: string } | { needsConfirmation: true };

async function call(method: 'POST' | 'DELETE', path: string, body?: unknown): Promise<Response> {
  if (!auth?.currentUser) throw new Error('Not signed in');
  return authedFetch(auth.currentUser, path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

/**
 * The recipe's public link: the existing one, or a new one when the user has
 * confirmed they may share it. Without that confirmation and no link yet,
 * resolves to `needsConfirmation`.
 */
export async function requestPublicLink(
  bistroId: string,
  recipeId: string,
  confirmRights: boolean,
): Promise<PublicLinkResult> {
  const res = await call('POST', '/api/public-recipe', { bistroId, recipeId, confirmRights });
  const body = (await res.json().catch(() => ({}))) as { token?: string; error?: string; code?: string };
  if (res.ok && body.token) return { token: body.token };
  if (body.code === 'confirm-rights') return { needsConfirmation: true };
  throw new Error(body.error ?? "That didn't go through. Try again.");
}

/** Stops sharing the recipe: its link then returns the same 404 as one that never existed. */
export async function revokePublicLink(bistroId: string, recipeId: string): Promise<void> {
  const q = `bistroId=${encodeURIComponent(bistroId)}&recipeId=${encodeURIComponent(recipeId)}`;
  const res = await call('DELETE', `/api/public-recipe?${q}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "Couldn't stop sharing. Try again.");
  }
}
