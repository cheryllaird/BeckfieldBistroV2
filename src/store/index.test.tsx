import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeIngredient, makePantryItem, makeRecipe, makeShoppingItem } from '../test/factories';

// The store talks to Firestore only through lib/firestore, so mocking that
// module (see lib/__mocks__) isolates it completely. lib/firebase needs no
// mock: without VITE_FIREBASE_* env it exports auth/db as null.
vi.mock('../lib/firestore');
vi.mock('../lib/idbStorage');
vi.mock('../lib/publicLinks', () => ({
  requestPublicLink: vi.fn(async () => 't'),
  revokePublicLink: vi.fn(async () => {}),
}));

const firestore = await import('../lib/firestore');
const publicLinks = await import('../lib/publicLinks');
const { getPendingSave, setPendingSave } = await import('../lib/pendingSave');
const { useStore } = await import('./index');

const initialState = useStore.getState();
const USER = { uid: 'user-1', name: 'Cheryl', email: 'cheryl@example.com' };
const NOW = 1_000_000;

const signedIn = () => useStore.setState({ user: USER, isAuthenticated: true });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  useStore.setState(initialState, true);
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('tip prompt', () => {
  const addMany = async (n: number, from = 0) => {
    for (let i = from; i < from + n; i++) await useStore.getState().addRecipe(makeRecipe({ id: `r${i}` }));
  };

  it('shows the thank-you note on the 5th saved recipe, once', async () => {
    signedIn();
    await addMany(4);
    expect(useStore.getState().tipPromptMilestone).toBeNull();

    await addMany(1, 4);
    expect(useStore.getState().tipPromptMilestone).toBe(5);
    expect(useStore.getState().tipPromptShown).toBe(true);

    useStore.getState().dismissTipPrompt();
    await addMany(5, 5);
    expect(useStore.getState().recipes).toHaveLength(10);
    expect(useStore.getState().tipPromptMilestone).toBeNull();
  });

  it('shows on the 10th for someone who already had more than 5', async () => {
    signedIn();
    useStore.setState({ recipes: Array.from({ length: 7 }, (_, i) => makeRecipe({ id: `old${i}`, userId: 'user-1' })) });
    await addMany(2);
    expect(useStore.getState().tipPromptMilestone).toBeNull();
    await addMany(1, 2);
    expect(useStore.getState().tipPromptMilestone).toBe(10);
  });

  it("counts only the user's own recipes, not other bistro members'", async () => {
    signedIn();
    useStore.setState({ recipes: Array.from({ length: 4 }, (_, i) => makeRecipe({ id: `ann${i}`, userId: 'ann' })) });
    await addMany(1);
    expect(useStore.getState().tipPromptMilestone).toBeNull();
  });

  it('opens and closes the donation panel, and closes it on sign-out', async () => {
    signedIn();
    useStore.getState().openSupportPanel();
    expect(useStore.getState().supportPanelOpen).toBe(true);
    useStore.getState().closeSupportPanel();
    expect(useStore.getState().supportPanelOpen).toBe(false);

    useStore.getState().openSupportPanel();
    await useStore.getState().signOut();
    expect(useStore.getState().supportPanelOpen).toBe(false);
  });

  it('remembers on this device that it was shown, and clears the note on sign-out', async () => {
    signedIn();
    await addMany(5);
    await useStore.getState().signOut();
    expect(useStore.getState().tipPromptMilestone).toBeNull();
    expect(useStore.getState().tipPromptShown).toBe(true);
  });
});

describe('recipes', () => {
  it('adds a recipe owned by the signed-in user, records its source and saves it', async () => {
    signedIn();

    await useStore.getState().addRecipe(makeRecipe({ id: 'r1', source: 'Nigella' }));

    const { recipes, knownSources } = useStore.getState();
    expect(recipes).toHaveLength(1);
    expect(recipes[0].userId).toBe('user-1');
    expect(knownSources).toEqual(['Nigella']);
    expect(firestore.saveRecipe).toHaveBeenCalledWith('user-1', expect.objectContaining({ id: 'r1' }));
    expect(firestore.saveKnownSources).toHaveBeenCalledWith('user-1', ['Nigella']);
  });

  it('puts new recipes first and does not duplicate known sources', async () => {
    await useStore.getState().addRecipe(makeRecipe({ id: 'r1', source: 'Nigella' }));
    await useStore.getState().addRecipe(makeRecipe({ id: 'r2', source: 'Nigella' }));

    expect(useStore.getState().recipes.map((r) => r.id)).toEqual(['r2', 'r1']);
    expect(useStore.getState().knownSources).toEqual(['Nigella']);
  });

  it('works offline-first without touching Firestore when signed out', async () => {
    await useStore.getState().addRecipe(makeRecipe());
    useStore.getState().deleteRecipe('recipe-1');

    expect(useStore.getState().recipes).toEqual([]);
    expect(firestore.saveRecipe).not.toHaveBeenCalled();
    expect(firestore.deleteRecipeDoc).not.toHaveBeenCalled();
  });

  it('remembers a new source typed while editing a recipe', async () => {
    signedIn();
    await useStore.getState().addRecipe(makeRecipe({ id: 'r1', source: 'Nigella' }));
    vi.mocked(firestore.saveKnownSources).mockClear();

    await useStore.getState().updateRecipe(makeRecipe({ id: 'r1', source: 'Jamie' }));
    expect(useStore.getState().knownSources).toEqual(['Nigella', 'Jamie']);
    expect(firestore.saveKnownSources).toHaveBeenCalledWith('user-1', ['Nigella', 'Jamie']);

    await useStore.getState().updateRecipe(makeRecipe({ id: 'r1', source: 'Jamie' }));
    expect(useStore.getState().knownSources).toEqual(['Nigella', 'Jamie']);
    expect(firestore.saveKnownSources).toHaveBeenCalledTimes(1);
  });

  it('updates and deletes recipes', async () => {
    signedIn();
    useStore.setState({ recipes: [makeRecipe({ id: 'r1', title: 'Old' })] });

    await useStore.getState().updateRecipe(makeRecipe({ id: 'r1', title: 'New' }));
    expect(useStore.getState().recipes[0].title).toBe('New');

    useStore.getState().deleteRecipe('r1');
    expect(useStore.getState().recipes).toEqual([]);
    expect(firestore.deleteRecipeDoc).toHaveBeenCalledWith('user-1', 'r1', undefined);
  });

  it("stops the recipe's public link when it is deleted (ADR 0028)", async () => {
    signedIn();
    useStore.setState({ activeBistroId: 'b1', recipes: [makeRecipe({ id: 'r1' })] });
    useStore.getState().deleteRecipe('r1');
    expect(publicLinks.revokePublicLink).toHaveBeenCalledWith('b1', 'r1');
  });

  it('leaves revoking to the server when the recipe is deleted offline', async () => {
    signedIn();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    useStore.setState({ recipes: [makeRecipe({ id: 'r1' })] });
    useStore.getState().deleteRecipe('r1');
    expect(firestore.deleteRecipeDoc).toHaveBeenCalled();
    expect(publicLinks.revokePublicLink).not.toHaveBeenCalled();
    onLine.mockRestore();
  });
});

describe('saving a recipe from a public link (ADR 0028)', () => {
  const shared = { title: 'Soup', source: 'BBC', servings: 4, prepTime: '', totalTime: '', ingredients: [], steps: ['Simmer.'] };

  it('adds a copy to the open bistro', async () => {
    signedIn();
    useStore.setState({ activeBistroId: 'b1' });
    const { id, alreadyThere } = await useStore.getState().savePublicRecipe(shared);
    expect(alreadyThere).toBe(false);
    expect(firestore.saveRecipe).toHaveBeenCalledWith('b1', expect.objectContaining({ id, title: 'Soup', userId: 'user-1' }));
  });

  it('keeps the cover shareable: a link never shows a page photo', async () => {
    signedIn();
    const { id } = await useStore.getState().savePublicRecipe({ ...shared, coverImage: 'data:image/png;base64,x' });
    expect(useStore.getState().recipes.find((r) => r.id === id)?.coverReplaced).toBe(true);
  });

  it("points to the recipe that's already there instead of adding it twice", async () => {
    signedIn();
    useStore.setState({ recipes: [makeRecipe({ id: 'r1', title: 'Soup', steps: ['Simmer.'] })] });
    expect(await useStore.getState().savePublicRecipe(shared)).toMatchObject({ id: 'r1', alreadyThere: true });
    expect(firestore.saveRecipe).not.toHaveBeenCalled();
  });

  it('with no method, tells recipes of the same name apart by their ingredients', async () => {
    signedIn();
    const flour = makeIngredient({ name: 'flour', quantity: 1, unit: 'cup' });
    useStore.setState({ recipes: [makeRecipe({ id: 'r1', title: 'Pancakes', steps: [], ingredients: [flour] })] });
    const save = (ingredients: (typeof flour)[]) => useStore.getState().savePublicRecipe({ ...shared, title: 'Pancakes', steps: [], ingredients });
    expect(await save([flour])).toMatchObject({ id: 'r1', alreadyThere: true });
    expect((await save([makeIngredient({ name: 'oats', quantity: 80, unit: 'g' })])).alreadyThere).toBe(false);
  });

  it('counts a save queued offline as saved, and reports any other failure', async () => {
    signedIn();
    vi.mocked(firestore.saveRecipe).mockRejectedValueOnce(new Error('SAVE_TIMEOUT'));
    expect((await useStore.getState().savePublicRecipe(shared)).alreadyThere).toBe(false);
    vi.mocked(firestore.saveRecipe).mockRejectedValueOnce(new Error('nope'));
    await expect(useStore.getState().savePublicRecipe({ ...shared, title: 'Stew' })).rejects.toThrow('nope');
  });
});

describe('multi-page photo imports (ADR 0026)', () => {
  // About the size of a 1200px q0.72 page as a data URL.
  const bigPage = (n: number) => `data:image/jpeg;base64,${String(n).repeat(400_000)}`;
  const migrated = () => useStore.setState({ user: USER, isAuthenticated: true, bistroMigrated: true });

  it('saves pages 2..N as their own docs and keeps the recipe doc under 1 MiB', async () => {
    migrated();
    await useStore.getState().addRecipe(makeRecipe({ id: 'r1', originalImage: bigPage(1) }), [bigPage(2), bigPage(3)]);

    expect(firestore.saveRecipePages).toHaveBeenCalledWith('user-1', 'r1', [bigPage(2), bigPage(3)]);
    const saved = vi.mocked(firestore.saveRecipe).mock.calls[0][1];
    expect(saved.pageCount).toBe(3);
    expect(saved.originalImage).toBe(bigPage(1)); // page 1 stays where older versions look
    expect(new Blob([JSON.stringify(saved)]).size).toBeLessThan(1024 * 1024);
    expect(useStore.getState().recipePages.r1).toEqual([bigPage(2), bigPage(3)]);
  });

  it('a single-photo recipe gets no pageCount and no page docs', async () => {
    migrated();
    await useStore.getState().addRecipe(makeRecipe({ id: 'r1' }), []);
    expect(firestore.saveRecipePages).not.toHaveBeenCalled();
    expect(vi.mocked(firestore.saveRecipe).mock.calls[0][1].pageCount).toBeUndefined();
  });

  it('keeps only page 1 while the library is still on the legacy paths', async () => {
    signedIn(); // bistroMigrated false
    await useStore.getState().addRecipe(makeRecipe({ id: 'r1' }), ['p2']);
    expect(firestore.saveRecipePages).not.toHaveBeenCalled();
    expect(vi.mocked(firestore.saveRecipe).mock.calls[0][1].pageCount).toBeUndefined();
  });

  it('deleting the recipe deletes its pages and forgets them', async () => {
    migrated();
    useStore.setState({ recipes: [makeRecipe({ id: 'r1', pageCount: 3 })], recipePages: { r1: ['p2', 'p3'] } });
    useStore.getState().deleteRecipe('r1');
    expect(firestore.deleteRecipeDoc).toHaveBeenCalledWith('user-1', 'r1', 3);
    expect(useStore.getState().recipePages).toEqual({});
  });

  it('loads pages on demand, and not again once all are in hand', async () => {
    migrated();
    useStore.setState({ recipes: [makeRecipe({ id: 'r1', pageCount: 3 })] });
    vi.mocked(firestore.loadRecipePages).mockResolvedValueOnce(['p2', null]);

    await useStore.getState().loadRecipePages('r1');
    expect(firestore.loadRecipePages).toHaveBeenCalledWith('user-1', 'r1', 3);
    expect(useStore.getState().recipePages.r1).toEqual(['p2', null]);

    vi.mocked(firestore.loadRecipePages).mockResolvedValueOnce(['p2', 'p3']);
    await useStore.getState().loadRecipePages('r1'); // a page was missing: try again
    expect(useStore.getState().recipePages.r1).toEqual(['p2', 'p3']);

    await useStore.getState().loadRecipePages('r1');
    expect(firestore.loadRecipePages).toHaveBeenCalledTimes(2);
  });

  it('does not load pages for single-photo or older recipes', async () => {
    migrated();
    useStore.setState({ recipes: [makeRecipe({ id: 'r1' })] });
    await useStore.getState().loadRecipePages('r1');
    expect(firestore.loadRecipePages).not.toHaveBeenCalled();
  });

  it('forgets a shared recipe waiting to be saved on sign-out, but not when the session expired', async () => {
    setPendingSave({ token: 'tok', title: 'Soup' });
    await useStore.getState().signOut({ expired: true });
    expect(getPendingSave()?.token).toBe('tok');
    await useStore.getState().signOut();
    expect(getPendingSave()).toBeNull();
  });

  it('forgets loaded pages on sign-out', async () => {
    migrated();
    useStore.setState({ recipePages: { r1: ['p2'] } });
    await useStore.getState().signOut();
    expect(useStore.getState().recipePages).toEqual({});
  });
});

describe('meal entries', () => {
  it('stamps updatedAt on add and update', () => {
    signedIn();
    const entry = { id: 'm1', date: '2026-03-18', type: 'custom' as const, customTitle: 'Tacos', servings: 2 };

    useStore.getState().addMealEntry(entry);
    expect(useStore.getState().mealEntries[0].updatedAt).toBe(NOW);

    vi.setSystemTime(NOW + 5);
    useStore.getState().updateMealEntry({ ...entry, servings: 4 });
    expect(useStore.getState().mealEntries[0]).toMatchObject({ servings: 4, updatedAt: NOW + 5 });
    expect(firestore.saveMealEntry).toHaveBeenCalledTimes(2);
  });

  it('deletes entries', () => {
    signedIn();
    useStore.setState({ mealEntries: [{ id: 'm1', date: '2026-03-18', type: 'custom', servings: 2 }] });

    useStore.getState().deleteMealEntry('m1');

    expect(useStore.getState().mealEntries).toEqual([]);
    expect(firestore.deleteMealEntryDoc).toHaveBeenCalledWith('user-1', 'm1');
  });
});

describe('shopping list', () => {
  const item = (id: string, order: number, overrides = {}) =>
    makeShoppingItem({ id, name: id, order, updatedAt: 100, checkedAt: 100, orderAt: 100, ...overrides });

  it('toggles an item by patching only the checked group', () => {
    signedIn();
    useStore.setState({ shoppingItems: [item('milk', 0)] });

    useStore.getState().toggleShoppingItem('milk');

    expect(useStore.getState().shoppingItems[0]).toMatchObject({ checked: true, checkedAt: NOW, updatedAt: 100 });
    expect(firestore.patchShoppingItems).toHaveBeenCalledWith('user-1', [
      { id: 'milk', checked: true, checkedAt: NOW },
    ]);
  });

  it('ignores toggling an unknown item', () => {
    signedIn();
    useStore.getState().toggleShoppingItem('nope');
    expect(firestore.patchShoppingItems).not.toHaveBeenCalled();
  });

  it('adds an item with fresh clocks and a full patch', () => {
    signedIn();
    useStore.getState().setShoppingItems([makeShoppingItem({ id: 'eggs', name: 'eggs' })]);

    expect(useStore.getState().shoppingItems[0]).toMatchObject({ id: 'eggs', order: 0, updatedAt: NOW });
    expect(firestore.patchShoppingItems).toHaveBeenCalledWith('user-1', [
      expect.objectContaining({ id: 'eggs', name: 'eggs', updatedAt: NOW }),
    ]);
  });

  it('removes an item by tombstoning it', () => {
    signedIn();
    useStore.setState({ shoppingItems: [item('milk', 0), item('bread', 1)] });

    useStore.getState().removeShoppingItem('milk');

    const state = useStore.getState();
    expect(state.shoppingItems.map((i) => i.id)).toEqual(['bread']);
    expect(state.shoppingTombstones).toEqual({ milk: NOW });
    expect(firestore.patchShoppingItems).toHaveBeenCalledWith(
      'user-1',
      expect.arrayContaining([{ id: 'milk', deleted: true, deletedAt: NOW }]),
    );
  });

  it('reorders by stamping only the items that moved', () => {
    signedIn();
    const [a, b, c] = [item('a', 0), item('b', 1), item('c', 2)];
    useStore.setState({ shoppingItems: [a, b, c] });

    useStore.getState().reorderShoppingItems([b, a, c]);

    const patches = vi.mocked(firestore.patchShoppingItems).mock.calls[0][1];
    expect(patches.map((p) => p.id)).toEqual(['b', 'a']);
    expect(useStore.getState().shoppingItems.find((i) => i.id === 'c')?.orderAt).toBe(100);
  });

  describe('moveShoppingItem', () => {
    const inList = (id: string, order: number, listType: 'immediate' | 'stock-up', overrides = {}) =>
      item(id, order, { listType, ...overrides });

    it('moves a ticked recipe item to the end of the other list as a plain unticked manual item', () => {
      signedIn();
      useStore.setState({
        shoppingItems: [
          inList('flour', 0, 'immediate', {
            checked: true,
            ingredientKey: 'flour',
            mealSources: [{ mealEntryId: 'm1', recipeTitle: 'Cake', scaledQuantity: 200, unit: 'g', ingredientName: 'flour' }],
          }),
          inList('salt', 1, 'stock-up'),
          inList('rice', 2, 'stock-up', { checked: true }),
        ],
      });

      useStore.getState().moveShoppingItem('flour', 'stock-up');

      const items = useStore.getState().shoppingItems;
      expect(items.map((i) => i.id)).toEqual(['salt', 'flour', 'rice']);
      const moved = items[1];
      expect(moved).toMatchObject({ name: 'flour', category: 'Dairy & Eggs', listType: 'stock-up', checked: false, manual: true });
      expect(moved.mealSources).toBeUndefined();
      expect(moved.ingredientKey).toBeUndefined();
      expect(firestore.patchShoppingItems).toHaveBeenCalledOnce();
    });

    it('moves the other way, and keeps a matching item on the destination list', () => {
      signedIn();
      useStore.setState({
        shoppingItems: [inList('milk', 0, 'stock-up'), inList('milk2', 1, 'immediate', { name: 'milk' })],
      });

      useStore.getState().moveShoppingItem('milk', 'immediate');

      const items = useStore.getState().shoppingItems;
      expect(items.map((i) => [i.id, i.listType])).toEqual([
        ['milk2', 'immediate'],
        ['milk', 'immediate'],
      ]);
    });

    it('lands first when the destination list is empty, and ignores unknown ids', () => {
      signedIn();
      useStore.setState({ shoppingItems: [inList('a', 0, 'immediate')] });

      useStore.getState().moveShoppingItem('nope', 'stock-up');
      expect(firestore.patchShoppingItems).not.toHaveBeenCalled();

      useStore.getState().moveShoppingItem('a', 'stock-up');
      expect(useStore.getState().shoppingItems[0]).toMatchObject({ id: 'a', listType: 'stock-up' });
    });
  });

  it('tombstones every item dropped from the list in one batch', () => {
    signedIn();
    useStore.setState({
      shoppingItems: [item('a', 0, { checked: true }), item('b', 1), item('c', 2, { checked: true })],
    });

    useStore.getState().setShoppingItems(useStore.getState().shoppingItems.filter((i) => !i.checked));

    expect(useStore.getState().shoppingItems.map((i) => i.id)).toEqual(['b']);
    expect(Object.keys(useStore.getState().shoppingTombstones).sort()).toEqual(['a', 'c']);
    expect(firestore.patchShoppingItems).toHaveBeenCalledTimes(1);
  });

  it('issues stamps that beat clocks from a device whose wall clock is ahead', () => {
    useStore.setState({ shoppingItems: [item('milk', 0, { updatedAt: NOW + 50_000 })] });

    useStore.getState().toggleShoppingItem('milk');

    expect(useStore.getState().shoppingItems[0].checkedAt).toBe(NOW + 50_001);
  });

  it('keeps the list locally when signed out', () => {
    useStore.getState().setShoppingItems([makeShoppingItem({ id: 'eggs' })]);

    expect(useStore.getState().shoppingItems).toHaveLength(1);
    expect(firestore.patchShoppingItems).not.toHaveBeenCalled();
  });
});

describe('pantry', () => {
  it('adds, updates and removes cupboard items', () => {
    signedIn();

    useStore.getState().addPantryItem(makePantryItem({ id: 'p1', name: 'salt' }));
    expect(useStore.getState().pantryItems[0].updatedAt).toBe(NOW);
    expect(firestore.savePantryItem).toHaveBeenCalledTimes(1);

    useStore.getState().updatePantryItem(makePantryItem({ id: 'p1', name: 'sea salt' }));
    expect(useStore.getState().pantryItems[0].name).toBe('sea salt');

    useStore.getState().removePantryItem('p1');
    expect(useStore.getState().pantryItems).toEqual([]);
    expect(firestore.deletePantryItemDoc).toHaveBeenCalledWith('user-1', 'p1');
  });

  it('reorders without bumping updatedAt, since only position changed', () => {
    signedIn();
    const a = makePantryItem({ id: 'a', order: 0, updatedAt: 5 });
    const b = makePantryItem({ id: 'b', name: 'pepper', order: 1, updatedAt: 5 });
    useStore.setState({ pantryItems: [a, b] });

    useStore.getState().reorderPantryItems([
      { ...b, order: 0 },
      { ...a, order: 1 },
    ]);

    const pantry = useStore.getState().pantryItems;
    expect(pantry.map((p) => [p.id, p.updatedAt])).toEqual([
      ['b', 5],
      ['a', 5],
    ]);
    expect(firestore.savePantryItems).toHaveBeenCalledTimes(1);
  });
});

describe('setPantryItemStock', () => {
  it('stamps the item, keeps it in the cupboard and saves it', () => {
    signedIn();
    const salt = makePantryItem({ id: 'p1', updatedAt: 1 });
    useStore.setState({ pantryItems: [salt] });

    useStore.getState().setPantryItemStock('p1', false);

    expect(useStore.getState().pantryItems[0]).toMatchObject({ id: 'p1', inStock: false, updatedAt: NOW });
    expect(firestore.savePantryItem).toHaveBeenCalledWith('user-1', expect.objectContaining({ id: 'p1', inStock: false }));
  });

  it('ignores unknown items', () => {
    signedIn();
    useStore.getState().setPantryItemStock('nope', false);
    expect(firestore.savePantryItem).not.toHaveBeenCalled();
  });
});

describe('writes lost to an SDK crash (#242)', () => {
  type Callbacks = {
    onMealEntries: (e: unknown[]) => void;
    onPantryItems: (p: unknown[]) => void;
  };
  const launch = () => {
    signedIn();
    useStore.getState().resubscribe();
    return vi.mocked(firestore.subscribeToUserData).mock.calls.at(-1)![2] as unknown as Callbacks;
  };
  const meal = (id: string) => ({ id, date: '2026-11-21', type: 'custom' as const, servings: 2, updatedAt: NOW });

  afterEach(async () => {
    await useStore.getState().signOut();
    localStorage.clear();
  });

  it('replays unsent writes before the first snapshot can arrive', () => {
    launch();
    expect(firestore.replayUnsentWrites).toHaveBeenCalledWith('user-1', 'user-1');
    expect(vi.mocked(firestore.replayUnsentWrites).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(firestore.subscribeToUserData).mock.invocationCallOrder[0],
    );
  });

  it('keeps a replayed add, drops a replayed delete, and still honours deletes from other devices', () => {
    // m1: added after the crash (replayed, so the snapshot includes it as pending).
    // m2: deleted after the crash (replayed delete, so the snapshot omits it).
    // m3: deleted on another device; nothing replays it.
    useStore.setState({ mealEntries: [meal('m1'), meal('m3'), meal('m4')] });
    const callbacks = launch();

    callbacks.onMealEntries([meal('m1'), meal('m4')]);

    expect(useStore.getState().mealEntries.map((e) => e.id)).toEqual(['m1', 'm4']);
  });

  it('applies the same rules to pantry items', () => {
    useStore.setState({ pantryItems: [makePantryItem({ id: 'p1' }), makePantryItem({ id: 'p3' })] });
    const callbacks = launch();

    callbacks.onPantryItems([makePantryItem({ id: 'p1' })]);

    expect(useStore.getState().pantryItems.map((p) => p.id)).toEqual(['p1']);
  });

  it('clears the outbox on sign-out', async () => {
    const { recordUnsentWrite, readUnsentWrites } = await vi.importActual<typeof import('../lib/unsentWrites')>(
      '../lib/unsentWrites',
    );
    signedIn();
    recordUnsentWrite({ uid: 'user-1', bistroId: 'user-1', collection: 'mealEntries', id: 'm1', kind: 'delete' });

    await useStore.getState().signOut();

    expect(readUnsentWrites()).toEqual([]);
  });
});

describe('saving to the device', () => {
  it("leaves none of the account's data behind once sign-out finishes", async () => {
    const { idbGetMany } = await import('../lib/idbStorage');
    const { flushPersistedState } = await import('../lib/storePersistence');
    const saved = async () => (await idbGetMany(['bistro-storage-v2', 'bistro-storage-v2:recipes'])).join();
    signedIn();
    useStore.setState({ recipes: [makeRecipe({ title: 'Secret stew' })] });
    await flushPersistedState();
    expect(await saved()).toContain('Secret stew');
    expect(await saved()).toContain(USER.email);

    await useStore.getState().signOut();
    expect(await saved()).not.toContain('Secret stew');
    expect(await saved()).not.toContain(USER.email);
  });
});
