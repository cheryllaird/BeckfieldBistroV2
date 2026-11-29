import type { StateStorage } from 'zustand/middleware';

// The dev-only page preview (preview.html, src/dev/preview.tsx) renders pages
// with factory data and no sign-in. On that page Firebase is never initialised
// and the store persists to memory, so the preview can't reach Firebase or
// overwrite the real app's IndexedDB state on the same origin.
// import.meta.env.DEV is false in production builds, so this is always false there.
export const isDevPreview =
  import.meta.env.DEV && typeof location !== 'undefined' && location.pathname === '/preview.html';

/** In-memory storage for the store's persist middleware while previewing. */
export function createMemoryStorage(): StateStorage {
  const items = new Map<string, string>();
  return {
    getItem: (name) => items.get(name) ?? null,
    setItem: (name, value) => { items.set(name, value); },
    removeItem: (name) => { items.delete(name); },
  };
}
