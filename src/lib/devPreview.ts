// The dev-only page preview (preview.html, src/dev/preview.tsx) renders pages
// with factory data and no sign-in. On that page Firebase is never initialised,
// and the store, the per-bistro scope cache and the unsent-writes outbox keep
// their data in memory, so the preview can't reach Firebase or change the real
// app's stored state (IndexedDB, localStorage) on the same origin.
// import.meta.env.DEV is false in production builds, so this is always false there.
export const isDevPreview =
  import.meta.env.DEV && typeof location !== 'undefined' && location.pathname === '/preview.html';

interface SyncStorage {
  getItem: (name: string) => string | null;
  setItem: (name: string, value: string) => void;
  removeItem: (name: string) => void;
}

/** In-memory key/value storage, used in place of IndexedDB and localStorage while previewing. */
export function createMemoryStorage(): SyncStorage {
  const items = new Map<string, string>();
  return {
    getItem: (name) => items.get(name) ?? null,
    setItem: (name, value) => { items.set(name, value); },
    removeItem: (name) => { items.delete(name); },
  };
}
