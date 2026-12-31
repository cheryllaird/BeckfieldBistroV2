import type { PersistStorage, StorageValue } from 'zustand/middleware';
import { idbGetMany, idbStorage, idbUpdate } from './idbStorage';
import { generateId } from './utils';

// How the Zustand store is saved to IndexedDB (ADR 0030).
//
// Zustand's own JSON storage converts and stores the whole persisted state
// inside every set(). Recipes carry their photos as base64, so ticking one
// shopping item rewrote the entire library, freezing the app before the tick
// was sent, and again on the device receiving it. Instead:
//
//  - Saves are grouped: the latest state is written SAVE_DELAY_MS after the
//    first unsaved change, or at once by flushPersistedState() (app hidden,
//    sign-out, crash recovery).
//  - Recipes are stored under their own key and rewritten only when they change.
//
// Recipes and the rest must never come from different moments: pairing one
// bistro's recipes with another's id would show, and re-send, them in the wrong
// bistro. So both are written in one transaction, and a revision stored beside
// the recipes tells this window whether another one has replaced them.

export const SAVE_DELAY_MS = 500;

/** The persisted state, as far as this module cares: recipes, and the rest. */
export interface PersistedState {
  recipes?: unknown;
}

const recipesKey = (name: string) => `${name}:recipes`;
const revisionKey = (name: string) => `${name}:recipes-rev`;

export function createStatePersistence(): {
  storage: PersistStorage<PersistedState>;
  flush: () => Promise<void>;
} {
  let pending: { name: string; value: StorageValue<PersistedState> } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Until the saved state has been read, the store holds only its defaults;
  // saving those would wipe what's on the device.
  let loaded = false;
  // The recipes known to be on the device, and the revision they were saved as.
  let saved: { recipes: unknown; revision: string } | null = null;

  const flush = async (): Promise<void> => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (!pending) return;
    const { name, value } = pending;
    pending = null;
    const { recipes, ...rest } = value.state;
    let next = saved;
    try {
      await idbUpdate(revisionKey(name), (current) => {
        const entries = { [name]: JSON.stringify({ ...value, state: rest }) };
        if (saved && saved.recipes === recipes && saved.revision === current) {
          next = saved;
          return entries;
        }
        next = { recipes, revision: generateId() };
        return {
          ...entries,
          [recipesKey(name)]: JSON.stringify(recipes),
          [revisionKey(name)]: next.revision,
        };
      });
      saved = next;
    } catch (e) {
      // Never let a failed save throw out of a store action; the change stays
      // live in memory and in Firestore, and the next change saves everything.
      console.error('Persist write failed (IndexedDB):', e);
    }
  };

  const load = async (name: string): Promise<StorageValue<PersistedState> | null> => {
    const [main, recipes, revision] = await idbGetMany([
      name,
      recipesKey(name),
      revisionKey(name),
    ]).catch(() => [null, null, null]);
    // idbStorage also covers the copy that very old versions kept in localStorage.
    const raw = main ?? (await idbStorage.getItem(name));
    if (raw == null) return null;
    const value = JSON.parse(raw) as StorageValue<PersistedState>;
    // Saved by a version that kept everything under one key: its recipes are the
    // current ones, and the next save splits them out.
    if ('recipes' in value.state) return value;
    if (recipes == null || revision == null) return value;
    const state = { ...value.state, recipes: JSON.parse(recipes) as unknown };
    saved = { recipes: state.recipes, revision };
    return { ...value, state };
  };

  return {
    flush,
    storage: {
      getItem: (name) => load(name).finally(() => { loaded = true; }),
      setItem: (name, value) => {
        if (!loaded) return;
        pending = { name, value };
        timer ??= setTimeout(() => void flush(), SAVE_DELAY_MS);
      },
      removeItem: async (name) => {
        pending = null;
        saved = null;
        await Promise.all([name, recipesKey(name), revisionKey(name)].map((key) => idbStorage.removeItem(key)));
      },
    },
  };
}

const persistence = createStatePersistence();

/** The app store's storage, for Zustand's `persist`. */
export const statePersistStorage = persistence.storage;

/** Saves any change still waiting to be written to the device. Never rejects. */
export const flushPersistedState = persistence.flush;
