import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Real lib/firestore, fake SDK: only the reconnect (network off, then on) and the write
// calls matter here.
const enableNetwork = vi.fn(async () => {});
const disableNetwork = vi.fn(async () => {});
const waitForPendingWrites = vi.fn(async () => {});
vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
  doc: vi.fn((parent: { path?: string } | undefined, id: string) => ({ path: `${parent?.path}/${id}` })),
  getDocs: vi.fn(async () => ({ docs: [] })),
  getDocsFromCache: vi.fn(async () => ({ docs: [] })),
  onSnapshot: vi.fn(),
  setDoc: vi.fn(async () => {}),
  deleteDoc: vi.fn(async () => {}),
  deleteField: vi.fn(),
  writeBatch: vi.fn(() => ({ set: vi.fn(), commit: vi.fn(async () => {}) })),
  addDoc: vi.fn(async () => {}),
  enableNetwork: () => enableNetwork(),
  disableNetwork: () => disableNetwork(),
  waitForPendingWrites: () => waitForPendingWrites(),
}));
const firebaseAuth = vi.hoisted(() => ({ currentUser: null as null | { uid: string } }));
vi.mock('./firebase', () => ({ db: {}, auth: firebaseAuth }));
vi.mock('./apiClient', () => ({ authedFetch: vi.fn() }));
vi.mock('./idbStorage');

const UNSENT_CHECK = 10_000;

// The throttle state is module-level, so load a fresh copy per test.
async function load() {
  vi.resetModules();
  return import('./firestore');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  enableNetwork.mockClear();
  disableNetwork.mockClear();
  waitForPendingWrites.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a change made on this device', () => {
  const neverConfirmed = () => waitForPendingWrites.mockReturnValue(new Promise(() => {}));

  it('goes out on the open connection, without restarting it', async () => {
    const fs = await load();
    for (let i = 0; i < 5; i++) {
      fs.patchShoppingItems('b', [{ id: `i${i}`, checked: true, checkedAt: 1 }]);
      await vi.advanceTimersByTimeAsync(3_000);
    }
    await vi.advanceTimersByTimeAsync(UNSENT_CHECK * 2);
    expect(disableNetwork).not.toHaveBeenCalled();
    expect(enableNetwork).not.toHaveBeenCalled();
  });

  it('reconnects once for a burst the server never confirms', async () => {
    neverConfirmed();
    const fs = await load();
    for (let i = 0; i < 5; i++) {
      fs.saveMealEntry('b', { id: `m${i}` } as never);
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(enableNetwork).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(UNSENT_CHECK * 3);
    expect(disableNetwork).toHaveBeenCalledTimes(1);
    expect(enableNetwork).toHaveBeenCalledTimes(1);
  });

  it('is checked afresh after an earlier one was confirmed', async () => {
    const fs = await load();
    fs.saveMealEntry('b', { id: 'm1' } as never);
    await vi.advanceTimersByTimeAsync(1_000);
    neverConfirmed();
    fs.saveMealEntry('b', { id: 'm2' } as never);
    await vi.advanceTimersByTimeAsync(UNSENT_CHECK);
    expect(enableNetwork).toHaveBeenCalledTimes(1);
  });

  it('covers accepting a shared recipe', async () => {
    neverConfirmed();
    const fs = await load();
    await fs.acceptShare('s1', 'b', 'me', { title: 'Soup' } as never).catch(() => {});
    await vi.advanceTimersByTimeAsync(UNSENT_CHECK);
    expect(enableNetwork).toHaveBeenCalledTimes(1);
  });
});

describe('reconnectFirestore', () => {
  it('closes the old connection and queues the new one straight away', async () => {
    const fs = await load();
    // Never settles, as when the app is hidden again part-way.
    disableNetwork.mockReturnValueOnce(new Promise(() => {}));
    fs.reconnectFirestore();
    expect(disableNetwork).toHaveBeenCalledTimes(1);
    expect(enableNetwork).toHaveBeenCalledTimes(1);
    expect(disableNetwork.mock.invocationCallOrder[0]).toBeLessThan(enableNetwork.mock.invocationCallOrder[0]);
  });

  it('ignores a second call while the first is still connecting', async () => {
    const fs = await load();
    fs.reconnectFirestore();
    fs.reconnectFirestore();
    expect(enableNetwork).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5_000);
    fs.reconnectFirestore();
    expect(enableNetwork).toHaveBeenCalledTimes(2);
  });
});

describe('writes after the SDK has crashed', () => {
  // Once the SDK's async queue has failed, write calls throw synchronously
  // instead of rejecting. Those throws must neither escape to the caller (the
  // Plan-a-meal modal stayed open and a second tap added a duplicate) nor
  // bypass the crash recovery.
  const crash = () => {
    throw new Error('FIRESTORE (12.0.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: 47125)');
  };
  let reload: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.setDoc).mockImplementation(crash);
    vi.mocked(sdk.deleteDoc).mockImplementation(crash);
    vi.mocked(sdk.addDoc).mockImplementation(crash);
    vi.mocked(sdk.writeBatch).mockImplementation(
      () => ({ set: vi.fn(), commit: crash }) as never,
    );
    reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    sessionStorage.clear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.setDoc).mockImplementation(async () => {});
    vi.mocked(sdk.deleteDoc).mockImplementation(async () => {});
    vi.mocked(sdk.addDoc).mockImplementation(async () => ({}) as never);
    vi.mocked(sdk.writeBatch).mockImplementation(
      () => ({ set: vi.fn(), commit: vi.fn(async () => {}) }) as never,
    );
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('saveMealEntry does not throw and triggers the crash recovery reload', async () => {
    const fs = await load();
    expect(() => fs.saveMealEntry('b', { id: 'm1' } as never)).not.toThrow();
    vi.advanceTimersByTime(1_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('no fire-and-forget writer lets a synchronous throw escape', async () => {
    const fs = await load();
    const writes: Array<() => void> = [
      () => fs.saveMealEntry('b', { id: 'm1' } as never),
      () => fs.deleteMealEntryDoc('b', 'm1'),
      () => fs.deleteRecipeDoc('b', 'r1'),
      () => fs.deleteRecipeDoc('b', 'r1', 3),
      () => fs.saveRecipePages('b', 'r1', ['p2']),
      () => fs.patchShoppingItems('b', [{ id: 's1', checked: true } as never]),
      () => fs.deleteShoppingItemDoc('b', 's1'),
      () => fs.savePantryItem('b', { id: 'p1' } as never),
      () => fs.deletePantryItemDoc('b', 'p1'),
      () => fs.savePantryItems('b', [{ id: 'p1' } as never]),
      () => fs.saveCategoryOverride('b', { ingredientKey: 'salt' } as never),
      () => fs.deleteCategoryOverride('b', 'salt'),
      () => fs.logCategoryOverride('b', { ingredientKey: 'salt' } as never),
      () => fs.saveKnownSources('b', ['Book']),
      () => fs.saveTermsAcceptance('u', '1'),
      () => fs.saveDefaultBistro('u', 'b'),
    ];
    for (const write of writes) expect(write).not.toThrow();
  });
});

describe('unsent writes after a crash (#242)', () => {
  const crash = () => {
    throw new Error('FIRESTORE (12.0.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: 47125)');
  };
  const meal = { id: 'm1', date: '2026-11-21', type: 'custom', servings: 2 } as never;
  const pantry = { id: 'p1', name: 'Rice' } as never;

  beforeEach(() => {
    firebaseAuth.currentUser = { uid: 'me' };
    localStorage.clear();
    sessionStorage.clear();
    vi.stubGlobal('location', { ...window.location, reload: vi.fn() });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.setDoc).mockImplementation(async () => {});
    vi.mocked(sdk.deleteDoc).mockImplementation(async () => {});
    vi.mocked(sdk.writeBatch).mockImplementation(
      () => ({ set: vi.fn(), commit: vi.fn(async () => {}) }) as never,
    );
    firebaseAuth.currentUser = null;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function crashSdk() {
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.setDoc).mockImplementation(crash);
    vi.mocked(sdk.deleteDoc).mockImplementation(crash);
    vi.mocked(sdk.writeBatch).mockImplementation(() => ({ set: vi.fn(), commit: crash }) as never);
    return sdk;
  }

  it('records meal and pantry writes the crashed SDK refused', async () => {
    await crashSdk();
    const fs = await load();
    const { readUnsentWrites } = await import('./unsentWrites');

    fs.saveMealEntry('b', meal);
    fs.deleteMealEntryDoc('b', 'm2');
    fs.savePantryItem('b', pantry);
    fs.deletePantryItemDoc('b', 'p2');

    expect(readUnsentWrites()).toEqual([
      expect.objectContaining({ uid: 'me', bistroId: 'b', collection: 'mealEntries', id: 'm1', kind: 'set', data: meal }),
      expect.objectContaining({ collection: 'mealEntries', id: 'm2', kind: 'delete' }),
      expect.objectContaining({ collection: 'pantryItems', id: 'p1', kind: 'set', data: pantry }),
      expect.objectContaining({ collection: 'pantryItems', id: 'p2', kind: 'delete' }),
    ]);
  });

  it('records each item of a refused pantry reorder with its new order', async () => {
    await crashSdk();
    const fs = await load();
    const { readUnsentWrites } = await import('./unsentWrites');

    fs.savePantryItems('b', [{ id: 'p1' } as never, { id: 'p2' } as never]);

    expect(readUnsentWrites().map((r) => (r.kind === 'set' ? r.data : null))).toEqual([
      { id: 'p1', order: 0 },
      { id: 'p2', order: 1 },
    ]);
  });

  it('records nothing for writes that reached the offline queue', async () => {
    const fs = await load();
    const { readUnsentWrites } = await import('./unsentWrites');
    fs.saveMealEntry('b', meal);
    fs.deleteMealEntryDoc('b', 'm2');
    await vi.runAllTimersAsync();
    expect(readUnsentWrites()).toEqual([]);
  });

  it('replays only this user\'s writes to this bistro, then forgets them once acknowledged', async () => {
    const sdk = await import('firebase/firestore');
    const fs = await load();
    const { recordUnsentWrite, readUnsentWrites } = await import('./unsentWrites');
    recordUnsentWrite({ uid: 'me', bistroId: 'b', collection: 'mealEntries', id: 'm1', kind: 'set', data: meal });
    recordUnsentWrite({ uid: 'me', bistroId: 'b', collection: 'mealEntries', id: 'm2', kind: 'delete' });
    recordUnsentWrite({ uid: 'me', bistroId: 'other', collection: 'mealEntries', id: 'm3', kind: 'delete' });
    recordUnsentWrite({ uid: 'someone-else', bistroId: 'b', collection: 'mealEntries', id: 'm4', kind: 'delete' });
    vi.mocked(sdk.setDoc).mockClear();
    vi.mocked(sdk.deleteDoc).mockClear();

    fs.replayUnsentWrites('b', 'me');

    expect(sdk.setDoc).toHaveBeenCalledTimes(1);
    expect(sdk.setDoc).toHaveBeenCalledWith(expect.anything(), meal);
    expect(sdk.deleteDoc).toHaveBeenCalledTimes(1);
    await vi.runAllTimersAsync();
    expect(readUnsentWrites().map((r) => r.id)).toEqual(['m3', 'm4']);
  });

  it('keeps a record while the SDK is still crashed, and forgets one the server rejects', async () => {
    const sdk = await crashSdk();
    const fs = await load();
    const { recordUnsentWrite, readUnsentWrites } = await import('./unsentWrites');
    recordUnsentWrite({ uid: 'me', bistroId: 'b', collection: 'mealEntries', id: 'm1', kind: 'set', data: meal });

    fs.replayUnsentWrites('b', 'me');
    await vi.runAllTimersAsync();
    expect(readUnsentWrites()).toHaveLength(1);

    vi.mocked(sdk.setDoc).mockImplementation(async () => {
      throw new Error('permission-denied');
    });
    fs.replayUnsentWrites('b', 'me');
    await vi.runAllTimersAsync();
    expect(readUnsentWrites()).toEqual([]);
  });
});

describe('recipe saves after a crash (ADR 0027)', () => {
  const crash = () => {
    throw new Error('FIRESTORE (12.19.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: 47125)');
  };
  const photo = 'data:image/jpeg;base64,' + 'A'.repeat(100);
  const recipe = { id: 'r1', title: 'Soup', steps: ['Boil'], originalImage: photo, coverImage: photo, pageCount: 2 } as never;
  let reload: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    firebaseAuth.currentUser = { uid: 'me' };
    localStorage.clear();
    sessionStorage.clear();
    reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.setDoc).mockImplementation(crash);
  });

  afterEach(async () => {
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.setDoc).mockImplementation(async () => {});
    firebaseAuth.currentUser = null;
    const { setPageUnloading } = await import('./pageLifecycle');
    setPageUnloading(false);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Production, 2026-12-11: a save after the SDK crashed showed "Recipe not
  // saved" and the recipe was lost.
  it('keeps the refused recipe for replay and restarts the app', async () => {
    const fs = await load();
    const { readUnsentWrites } = await import('./unsentWrites');

    await expect(fs.saveRecipe('b', recipe)).rejects.toMatchObject({ name: 'RecipeSaveRefusedError', kept: true, withoutPhotos: false });
    expect(readUnsentWrites()).toEqual([expect.objectContaining({ uid: 'me', bistroId: 'b', collection: 'recipes', id: 'r1', kind: 'set', data: recipe })]);
    vi.advanceTimersByTime(1_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps just the text when the photos do not fit, merged so an edit keeps the saved photos', async () => {
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (value.includes('data:image')) throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
    const fs = await load();
    const { readUnsentWrites } = await import('./unsentWrites');

    await expect(fs.saveRecipe('b', recipe)).rejects.toMatchObject({ kept: true, withoutPhotos: true });
    const [record] = readUnsentWrites();
    expect(record).toMatchObject({ collection: 'recipes', id: 'r1', kind: 'set', merge: true, data: { id: 'r1', title: 'Soup' } });
    expect(JSON.stringify(record)).not.toContain('data:image');
  });

  it('says so when the recipe could not be kept at all', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    const fs = await load();
    await expect(fs.saveRecipe('b', recipe)).rejects.toMatchObject({ kept: false });
  });

  it('replays a kept recipe, merging one kept without its photos', async () => {
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.setDoc).mockImplementation(async () => {});
    const fs = await load();
    const { recordUnsentWrite, readUnsentWrites } = await import('./unsentWrites');
    recordUnsentWrite({ uid: 'me', bistroId: 'b', collection: 'recipes', id: 'r1', kind: 'set', data: recipe });
    recordUnsentWrite({ uid: 'me', bistroId: 'b', collection: 'recipes', id: 'r2', kind: 'set', data: { id: 'r2' } as never, merge: true });
    vi.mocked(sdk.setDoc).mockClear();

    fs.replayUnsentWrites('b', 'me');

    expect(sdk.setDoc).toHaveBeenCalledWith({ path: 'users/b/recipes/r1' }, recipe);
    expect(sdk.setDoc).toHaveBeenCalledWith({ path: 'users/b/recipes/r2' }, { id: 'r2' }, { merge: true });
    await vi.runAllTimersAsync();
    expect(readUnsentWrites()).toEqual([]);
  });

  it('a crash while the page is unloading neither reloads nor uses up the recovery allowance', async () => {
    const fs = await load();
    const { setPageUnloading } = await import('./pageLifecycle');
    const err = new Error('FIRESTORE (12.19.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: ca9)');

    setPageUnloading(true);
    expect(fs.recoverIfSdkCrashed(err)).toBe(false);
    expect(sessionStorage.getItem('bistro-firestore-recovery-at')).toBeNull();

    // The next page (here: the same one, alive again) can still recover.
    setPageUnloading(false);
    expect(fs.recoverIfSdkCrashed(err)).toBe(true);
    vi.advanceTimersByTime(1_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('recipe pages (ADR 0026)', () => {
  const pageDocs = (...ns: number[]) => ({
    docs: ns.map((n) => ({ id: String(n), data: () => ({ n, dataUrl: `p${n}` }) })),
  });
  const paths = (calls: unknown[][]) => calls.map((c) => (c[0] as { path: string }).path);

  beforeEach(async () => {
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.setDoc).mockClear();
    vi.mocked(sdk.deleteDoc).mockClear();
    vi.mocked(sdk.getDocs).mockReset().mockResolvedValue({ docs: [] } as never);
    vi.mocked(sdk.getDocsFromCache).mockReset().mockResolvedValue({ docs: [] } as never);
  });

  it('saves pages 2..N as one doc each under the recipe', async () => {
    const sdk = await import('firebase/firestore');
    const fs = await load();
    fs.setDataRoot(true);
    fs.saveRecipePages('b1', 'r1', ['p2', 'p3']);
    expect(paths(vi.mocked(sdk.setDoc).mock.calls)).toEqual([
      'bistros/b1/recipes/r1/pages/2',
      'bistros/b1/recipes/r1/pages/3',
    ]);
    expect(vi.mocked(sdk.setDoc).mock.calls[1][1]).toEqual({ n: 3, dataUrl: 'p3' });
  });

  it('deleting a recipe deletes its page docs too; a single-photo recipe has none', async () => {
    const sdk = await import('firebase/firestore');
    const fs = await load();
    fs.setDataRoot(true);
    fs.deleteRecipeDoc('b1', 'r1', 3);
    expect(paths(vi.mocked(sdk.deleteDoc).mock.calls)).toEqual([
      'bistros/b1/recipes/r1/pages/2',
      'bistros/b1/recipes/r1/pages/3',
      'bistros/b1/recipes/r1',
    ]);

    vi.mocked(sdk.deleteDoc).mockClear();
    fs.deleteRecipeDoc('b1', 'r2');
    expect(paths(vi.mocked(sdk.deleteDoc).mock.calls)).toEqual(['bistros/b1/recipes/r2']);
  });

  it('loads pages from the local cache without asking the server when all are there', async () => {
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.getDocsFromCache).mockResolvedValue(pageDocs(3, 2) as never);
    const fs = await load();
    expect(await fs.loadRecipePages('b1', 'r1', 3)).toEqual(['p2', 'p3']);
    expect(sdk.getDocs).not.toHaveBeenCalled();
  });

  it('asks the server for pages the cache lacks', async () => {
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.getDocsFromCache).mockResolvedValue(pageDocs(2) as never);
    vi.mocked(sdk.getDocs).mockResolvedValue(pageDocs(2, 3) as never);
    const fs = await load();
    expect(await fs.loadRecipePages('b1', 'r1', 3)).toEqual(['p2', 'p3']);
  });

  it('offline, gives what the cache has and null for the rest', async () => {
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.getDocsFromCache).mockRejectedValue(new Error('unavailable'));
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fs = await load();
    expect(await fs.loadRecipePages('b1', 'r1', 3)).toEqual([null, null]);
    expect(sdk.getDocs).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('a failed server read keeps the cached pages', async () => {
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.getDocsFromCache).mockResolvedValue(pageDocs(2) as never);
    vi.mocked(sdk.getDocs).mockRejectedValue(new Error('permission-denied'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fs = await load();
    expect(await fs.loadRecipePages('b1', 'r1', 3)).toEqual(['p2', null]);
    vi.restoreAllMocks();
  });
});

describe('recipe pages: a hostile pageCount', () => {
  it('never deletes or loads more than 4 pages', async () => {
    const sdk = await import('firebase/firestore');
    vi.mocked(sdk.deleteDoc).mockClear();
    const fs = await load();
    fs.deleteRecipeDoc('b1', 'r1', 1e9);
    expect(sdk.deleteDoc).toHaveBeenCalledTimes(4); // pages 2–4 and the recipe
    expect(await fs.loadRecipePages('b1', 'r1', 1e9)).toHaveLength(3);
  });
});
