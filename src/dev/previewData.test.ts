import { describe, expect, it } from 'vitest';
import { needsTermsAcceptance } from '../lib/legal';
import { createMemoryStorage, isDevPreview } from '../lib/devPreview';
import { PREVIEW_PAGES, PREVIEW_UID, previewPageFrom, previewState } from './previewData';

describe('previewPageFrom', () => {
  it('reads a known page from the query string', () => {
    expect(previewPageFrom('?page=library')).toBe('library');
    expect(previewPageFrom('?page=new-recipe')).toBe('new-recipe');
  });

  it('gives null for a missing or unknown page, including prototype keys', () => {
    expect(previewPageFrom('')).toBeNull();
    expect(previewPageFrom('?page=nope')).toBeNull();
    expect(previewPageFrom('?page=constructor')).toBeNull();
    expect(previewPageFrom('?page=__proto__')).toBeNull();
  });

  it('opens every page at an app route', () => {
    for (const path of Object.values(PREVIEW_PAGES)) expect(path).toMatch(/^\/(recipes|plan|list|pantry|settings)/);
  });
});

describe('previewState', () => {
  const state = previewState(new Date(2026, 10, 29));

  it('is signed in, past the splash and terms, in its own bistro', () => {
    expect(state).toMatchObject({ isAuthenticated: true, splashDone: true, bistroMigrated: true, activeBistroId: null });
    expect(state.user?.uid).toBe(PREVIEW_UID);
    expect(needsTermsAcceptance(state.termsAcceptedVersion)).toBe(false);
    expect(state.bistros?.[PREVIEW_UID]?.memberUids).toEqual([PREVIEW_UID]);
  });

  it('has a Gemini key set, so New recipe shows its URL and Photo tabs', () => {
    expect(state.hasGeminiApiKey).toBe(true);
  });

  it('plans meals from today and only for recipes that exist', () => {
    expect(state.mealEntries?.[0].date).toBe('2026-11-29');
    const ids = new Set(state.recipes?.map((r) => r.id));
    for (const m of state.mealEntries ?? []) if (m.recipeId) expect(ids.has(m.recipeId)).toBe(true);
    expect(ids.has(PREVIEW_PAGES.recipe.split('/').pop()!)).toBe(true);
  });

  it('uses unique ids', () => {
    for (const list of [state.recipes, state.mealEntries, state.shoppingItems, state.pantryItems]) {
      const ids = (list ?? []).map((x) => x.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe('devPreview', () => {
  it('is off outside /preview.html', () => {
    expect(isDevPreview).toBe(false);
  });

  it('memory storage keeps values in memory only', () => {
    const storage = createMemoryStorage();
    expect(storage.getItem('k')).toBeNull();
    storage.setItem('k', 'v');
    expect(storage.getItem('k')).toBe('v');
    storage.removeItem('k');
    expect(storage.getItem('k')).toBeNull();
    expect(createMemoryStorage().getItem('k')).toBeNull();
  });
});
