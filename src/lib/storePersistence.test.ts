import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeRecipe, makeShoppingItem } from '../test/factories';

vi.mock('./idbStorage');

const idb = await import('./idbStorage');
const { createStatePersistence, SAVE_DELAY_MS } = await import('./storePersistence');

let n = 0;
let name: string;
const read = (key: string) => idb.idbStorage.getItem(key) as Promise<string | null>;
const value = (state: Record<string, unknown>) => ({ state, version: 0 });

/** A window of the app that has finished loading its saved state. */
async function openWindow() {
  const p = createStatePersistence();
  const loaded = await p.storage.getItem(name);
  return { ...p, loaded };
}

beforeEach(() => {
  vi.useFakeTimers();
  name = `store-${n++}`;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('store persistence', () => {
  it('groups rapid changes into one save of the latest state', async () => {
    const w = await openWindow();
    for (let i = 1; i <= 5; i++) w.storage.setItem(name, value({ recipes: [], tick: i }));
    expect(await read(name)).toBeNull();

    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(JSON.parse((await read(name))!)).toEqual(value({ tick: 5 }));
  });

  it('keeps saving during a long burst instead of waiting for it to end', async () => {
    const w = await openWindow();
    for (let i = 0; i < 10; i++) {
      w.storage.setItem(name, value({ recipes: [], tick: i }));
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS / 4);
    }
    expect(await read(name)).not.toBeNull();
  });

  it('does not touch the recipes when only the shopping list changes', async () => {
    const recipes = [makeRecipe({ coverImage: 'data:photo' })];
    const w = await openWindow();
    w.storage.setItem(name, value({ recipes }));
    await w.flush();

    const stringify = vi.spyOn(JSON, 'stringify');
    w.storage.setItem(name, value({ recipes, shoppingItems: [makeShoppingItem()] }));
    await w.flush();
    expect(stringify.mock.results.some((r) => String(r.value).includes('data:photo'))).toBe(false);

    const reopened = await openWindow();
    expect(reopened.loaded?.state).toMatchObject({ recipes, shoppingItems: [{ id: makeShoppingItem().id }] });
  });

  it('does not rewrite unchanged recipes after a relaunch', async () => {
    const first = await openWindow();
    first.storage.setItem(name, value({ recipes: [makeRecipe()] }));
    await first.flush();
    const revision = await read(`${name}:recipes-rev`);

    const second = await openWindow();
    second.storage.setItem(name, value({ ...second.loaded!.state, tick: 1 }));
    await second.flush();
    expect(await read(`${name}:recipes-rev`)).toBe(revision);
  });

  it("never pairs one window's state with another window's recipes", async () => {
    const mine = [makeRecipe({ id: 'mine' })];
    const a = await openWindow();
    a.storage.setItem(name, value({ recipes: mine, activeBistroId: null }));
    await a.flush();
    const b = await openWindow();
    b.storage.setItem(name, value({ recipes: [makeRecipe({ id: 'anns' })], activeBistroId: 'ann' }));
    await b.flush();

    // Window A's recipes haven't changed, but they're no longer the saved ones.
    a.storage.setItem(name, value({ recipes: mine, activeBistroId: null, tick: 1 }));
    await a.flush();
    expect((await openWindow()).loaded?.state).toMatchObject({ activeBistroId: null, recipes: [{ id: 'mine' }] });
  });

  it('reads state saved by a version that kept everything under one key, then splits it', async () => {
    const recipes = [makeRecipe({ id: 'old' })];
    await idb.idbStorage.setItem(name, JSON.stringify(value({ recipes, tick: 1 })));
    const w = await openWindow();
    expect(w.loaded?.state).toEqual({ recipes, tick: 1 });

    w.storage.setItem(name, w.loaded!);
    await w.flush();
    expect(JSON.parse((await read(name))!).state).toEqual({ tick: 1 });
    expect((await openWindow()).loaded?.state).toEqual({ recipes, tick: 1 });
  });

  it('ignores changes made before the saved state has been read', async () => {
    await idb.idbStorage.setItem(name, JSON.stringify(value({ recipes: [], tick: 1 })));
    const p = createStatePersistence();
    p.storage.setItem(name, value({ recipes: [] }));
    await p.flush();
    expect(JSON.parse((await read(name))!).state.tick).toBe(1);
  });

  it('survives a failed save and writes everything, recipes included, next time', async () => {
    const recipes = [makeRecipe()];
    const w = await openWindow();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(JSON, 'stringify').mockImplementationOnce(() => { throw new Error('quota'); });
    w.storage.setItem(name, value({ recipes }));
    await expect(w.flush()).resolves.toBeUndefined();
    expect(await read(name)).toBeNull();

    w.storage.setItem(name, value({ recipes, tick: 1 }));
    await w.flush();
    expect((await openWindow()).loaded?.state).toEqual({ recipes, tick: 1 });
  });

  it('removes the recipes along with the rest', async () => {
    const w = await openWindow();
    w.storage.setItem(name, value({ recipes: [makeRecipe()] }));
    await w.flush();
    await w.storage.removeItem(name);
    expect(await read(name)).toBeNull();
    expect(await read(`${name}:recipes`)).toBeNull();
  });
});
