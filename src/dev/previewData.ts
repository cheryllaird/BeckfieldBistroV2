// Seed data for the dev-only page preview (preview.html). Built from the test
// factories so the preview shows the same shapes the tests use.

import { LEGAL } from '../lib/legal';
import { makeIngredient, makeMealEntry, makePantryItem, makeRecipe, makeShoppingItem } from '../test/factories';
import type { AppState } from '../types';

export const PREVIEW_UID = 'preview-user';

/** Pages the preview can show: `?page=<name>` → the route it opens at. */
export const PREVIEW_PAGES = {
  library: '/recipes',
  recipe: '/recipes/recipe-1',
  'new-recipe': '/recipes/new',
  plan: '/plan',
  list: '/list',
  pantry: '/pantry',
  settings: '/settings',
} as const;

export type PreviewPage = keyof typeof PREVIEW_PAGES;

/** The page named in the query string, or null when it is missing or unknown. */
export function previewPageFrom(search: string): PreviewPage | null {
  const page = new URLSearchParams(search).get('page');
  return page && Object.hasOwn(PREVIEW_PAGES, page) ? (page as PreviewPage) : null;
}

function isoDate(daysFromToday: number, today: Date): string {
  const d = new Date(today);
  d.setDate(d.getDate() + daysFromToday);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A signed-in user with a small library, this week's plan, a list and a cupboard. */
export function previewState(today = new Date()): Partial<AppState> {
  const user = { uid: PREVIEW_UID, name: 'Preview Cook', email: 'preview@example.com' };
  const recipes = [
    makeRecipe({
      id: 'recipe-1',
      userId: PREVIEW_UID,
      title: 'Chicken Traybake',
      ingredients: [
        makeIngredient({ name: 'chicken thighs', quantity: 8, unit: '' }),
        makeIngredient({ name: 'red onion', quantity: 2, unit: '' }),
        makeIngredient({ name: 'olive oil', quantity: 2, unit: 'tbsp' }),
      ],
      steps: ['Heat the oven to 200°C.', 'Toss everything in a tin with the oil.', 'Roast for 40 minutes.'],
    }),
    makeRecipe({ id: 'recipe-2', userId: PREVIEW_UID, title: 'Lentil Soup', source: 'Family favourite' }),
    makeRecipe({ id: 'recipe-3', userId: PREVIEW_UID, title: 'Lemon Drizzle Cake', source: 'bbcgoodfood.com' }),
  ];
  return {
    splashDone: true,
    isAuthenticated: true,
    user,
    termsAcceptedVersion: LEGAL.termsVersion,
    bistroMigrated: true,
    // So New recipe shows its URL and Photo tabs (pick and crop work; reading a recipe needs the real API).
    hasGeminiApiKey: true,
    activeBistroId: null,
    bistros: {
      [PREVIEW_UID]: {
        id: PREVIEW_UID,
        name: 'Preview Bistro',
        ownerUid: PREVIEW_UID,
        createdAt: '2026-01-01T00:00:00.000Z',
        memberUids: [PREVIEW_UID],
        members: { [PREVIEW_UID]: { name: user.name, email: user.email, joinedAt: '2026-01-01T00:00:00.000Z' } },
      },
    },
    recipes,
    mealEntries: [
      makeMealEntry({ id: 'meal-1', date: isoDate(0, today), recipeId: 'recipe-1' }),
      makeMealEntry({ id: 'meal-2', date: isoDate(1, today), recipeId: 'recipe-2', servings: 2 }),
      makeMealEntry({ id: 'meal-3', date: isoDate(2, today), type: 'dining-out', recipeId: undefined, location: 'The Fox' }),
    ],
    shoppingItems: [
      makeShoppingItem({ id: 'item-1', name: 'milk', category: 'Dairy & Eggs' }),
      makeShoppingItem({ id: 'item-2', name: '2 red onions', category: 'Vegetables' }),
      makeShoppingItem({ id: 'item-3', name: 'chicken thighs', category: 'Meat & Seafood', checked: true }),
      makeShoppingItem({ id: 'item-4', name: 'kitchen roll', category: 'Other', listType: 'stock-up' }),
    ],
    pantryItems: [
      makePantryItem({ id: 'pantry-1', name: 'salt', normalizedName: 'salt', category: 'Herbs & Spices' }),
      makePantryItem({ id: 'pantry-2', name: 'olive oil', normalizedName: 'olive oil', category: 'Pantry' }),
      makePantryItem({ id: 'pantry-3', name: 'plain flour', normalizedName: 'plain flour', category: 'Pantry' }),
    ],
  };
}
