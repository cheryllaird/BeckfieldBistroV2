import { idbStorage } from './idbStorage';
import { createMemoryStorage, isDevPreview } from './devPreview';
import type { AppState } from '../types';

// Per-bistro offline cache. The persisted Zustand store only holds the bistro
// being viewed; when the user switches away, that bistro's collections are
// parked here so switching back is instant and works offline, rather than
// wiping and re-downloading every recipe image.
//
// Keys include the signed-in uid so one account on a shared device can never
// load another account's parked copy.

// The dev-only page preview keeps its parked copies in memory
const storage = isDevPreview ? createMemoryStorage() : idbStorage;

export type ScopeData = Pick<
  AppState,
  'recipes' | 'mealEntries' | 'shoppingItems' | 'shoppingTombstones' | 'pantryItems' | 'categoryOverrides' | 'shelfOverrides' | 'knownSources'
>;

export const EMPTY_SCOPE: ScopeData = {
  recipes: [],
  mealEntries: [],
  shoppingItems: [],
  shoppingTombstones: {},
  pantryItems: [],
  categoryOverrides: {},
  shelfOverrides: {},
  knownSources: [],
};

const key = (uid: string, bistroId: string) => `bistro-cache:${uid}:${bistroId}`;

export function pickScopeData(s: ScopeData): ScopeData {
  return {
    recipes: s.recipes,
    mealEntries: s.mealEntries,
    shoppingItems: s.shoppingItems,
    shoppingTombstones: s.shoppingTombstones,
    pantryItems: s.pantryItems,
    categoryOverrides: s.categoryOverrides,
    shelfOverrides: s.shelfOverrides,
    knownSources: s.knownSources,
  };
}

export async function saveScopeCache(uid: string, bistroId: string, data: ScopeData): Promise<void> {
  await storage.setItem(key(uid, bistroId), JSON.stringify(data));
}

export async function loadScopeCache(uid: string, bistroId: string): Promise<ScopeData> {
  try {
    const raw = await storage.getItem(key(uid, bistroId));
    return raw ? { ...EMPTY_SCOPE, ...(JSON.parse(raw as string) as Partial<ScopeData>) } : EMPTY_SCOPE;
  } catch {
    return EMPTY_SCOPE;
  }
}

export async function clearScopeCache(uid: string, bistroId: string): Promise<void> {
  await storage.removeItem(key(uid, bistroId));
}
