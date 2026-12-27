import { isDevPreview } from './devPreview';

// The public link (ADR 0028) a visitor asked to save, kept on this device while
// they sign in or join. PendingRecipeSave adds the recipe once they're in the
// app. It is only ever set by a tap on the public page, so opening a link can't
// add anything to someone's bistro by itself.

const KEY = 'bistro-pending-save';
export interface PendingSave {
  token: string;
  /** The recipe's title, to name it on the sign-in page. */
  title: string;
}

/** Forgotten after a day, so an abandoned sign-up doesn't surprise anyone later. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function setPendingSave({ token, title }: PendingSave, now = Date.now()): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ token, title, at: now }));
  } catch {
    // Storage blocked: they reach the app, and can open the link again to save it.
  }
}

export function getPendingSave(now = Date.now()): PendingSave | null {
  if (isDevPreview) return null;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { token?: unknown; title?: unknown; at?: unknown } | null;
    if (typeof saved?.token === 'string' && typeof saved.at === 'number' && now - saved.at < MAX_AGE_MS) {
      return { token: saved.token, title: typeof saved.title === 'string' ? saved.title : '' };
    }
    if (saved) localStorage.removeItem(KEY);
  } catch {
    // Blocked or damaged: nothing to save.
  }
  return null;
}

export function clearPendingSave(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing was stored.
  }
}
