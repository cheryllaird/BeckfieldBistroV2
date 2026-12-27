// Lives in api/_tests/ so it isn't deployed as a function (see function-count.test.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// A small in-memory Firestore: docs keyed by path, with just the calls
// public-recipe makes.
const store = vi.hoisted(() => new Map<string, Record<string, unknown>>());

const fakeDb = vi.hoisted(() => {
  const ref = (path: string) => ({
    path,
    id: path.split('/').pop()!,
    collection: (name: string) => col(`${path}/${name}`),
    get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
    create: async (data: Record<string, unknown>) => {
      if (store.has(path)) throw new Error('exists');
      store.set(path, data);
    },
    delete: async () => void store.delete(path),
  });
  type Filter = [string, unknown];
  const query = (path: string, filters: Filter[]) => ({
    where: (field: string, _op: string, value: unknown) => query(path, [...filters, [field, value]]),
    select: () => query(path, filters),
    get: async () => {
      const docs = [...store.keys()]
        .filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes('/'))
        .filter((k) => filters.every(([f, v]) => store.get(k)?.[f] === v))
        .map((k) => ({ id: ref(k).id, ref: ref(k), data: () => store.get(k)! }));
      return { docs, empty: docs.length === 0, size: docs.length };
    },
  });
  const col = (path: string) => ({ doc: (id: string) => ref(`${path}/${id}`), ...query(path, []) });
  return { collection: (name: string) => col(name) };
});

const getUser = vi.fn();
// As in firebase-admin, Firestore can't be used until the app is initialised.
const admin = vi.hoisted(() => ({ ready: false }));
const initFirebaseAdmin = vi.hoisted(() => vi.fn(() => void (admin.ready = true)));
vi.mock('../_utils/auth.js', () => ({
  initFirebaseAdmin,
  getUser: (req: VercelRequest) => {
    initFirebaseAdmin();
    return getUser(req);
  },
}));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => {
    if (!admin.ready) throw new Error('The default Firebase app does not exist.');
    return fakeDb;
  },
}));

import handler from '../public-recipe';
import { PUBLIC_GET_LIMIT } from '../_utils/publicRecipeRules';

const recipe = {
  id: 'r1',
  userId: 'u1',
  title: 'Soup',
  source: 'BBC',
  sourceUrl: 'https://www.bbc.co.uk/food/soup',
  coverImage: 'data:image/jpeg;base64,/9j/4AAR',
  originalImage: 'data:image/jpeg;base64,/9j/4AAQ',
  coverReplaced: true,
  servings: 4,
  prepTime: '',
  totalTime: '',
  ingredients: [{ name: 'leek', quantity: 2, unit: '', originalText: '2 leeks' }],
  steps: ['Chop'],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

let ipCounter = 0;
async function call(method: string, init: { query?: Record<string, string>; body?: unknown; ip?: string } = {}) {
  const res = { status: vi.fn(), json: vi.fn(), setHeader: vi.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  const req = {
    method,
    headers: { authorization: 'Bearer t', 'x-forwarded-for': init.ip ?? `203.0.113.${++ipCounter}` },
    query: init.query ?? {},
    body: init.body,
  } as unknown as VercelRequest;
  await handler(req, res as unknown as VercelResponse);
  return { status: res.status.mock.calls[0]?.[0] as number, body: res.json.mock.calls[0]?.[0], headers: res.setHeader.mock.calls };
}

const publish = (body: Record<string, unknown> = {}) =>
  call('POST', { body: { bistroId: 'b1', recipeId: 'r1', create: true, ...body } });

beforeEach(() => {
  store.clear();
  store.set('bistros/b1', { ownerUid: 'u1', memberUids: ['u1', 'u2'] });
  store.set('bistros/b1/recipes/r1', recipe);
  getUser.mockReset();
  getUser.mockResolvedValue({ uid: 'u1', email: 'cook@example.com', name: 'Cook' });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/public-recipe', () => {
  it('needs a signed-in user', async () => {
    getUser.mockResolvedValue(null);
    expect((await publish()).status).toBe(401);
  });

  it('refuses an account without a verified email', async () => {
    getUser.mockResolvedValue({ uid: 'u1', email: '', name: 'Cook' });
    expect((await publish()).status).toBe(403);
    expect([...store.keys()].some((k) => k.startsWith('publicRecipes/'))).toBe(false);
  });

  it('refuses someone who is not a member of the bistro', async () => {
    getUser.mockResolvedValue({ uid: 'stranger', email: '', name: 'X' });
    expect((await publish()).status).toBe(403);
    expect([...store.keys()].some((k) => k.startsWith('publicRecipes/'))).toBe(false);
  });

  it('looks up a link without publishing the recipe', async () => {
    const r = await publish({ create: undefined });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ token: null });
    expect([...store.keys()].some((k) => k.startsWith('publicRecipes/'))).toBe(false);
  });

  it('stores only where the recipe is, and returns the same link when shared again', async () => {
    const first = await publish();
    expect(first.status).toBe(200);
    const token = first.body.token as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);

    expect(store.get(`publicRecipes/${token}`)).toEqual({
      fromUid: 'u1', bistroId: 'b1', recipeId: 'r1', createdAt: expect.any(String),
    });

    // Another member looking it up gets the same link.
    getUser.mockResolvedValue({ uid: 'u2', email: 'other@example.com', name: 'Other' });
    const again = await call('POST', { body: { bistroId: 'b1', recipeId: 'r1' } });
    expect(again.body).toEqual({ token });
    expect((await publish()).body).toEqual({ token });
  });

  it("refuses a recipe the link couldn't show", async () => {
    store.set('bistros/b1/recipes/r1', { ...recipe, title: '' });
    expect((await publish()).status).toBe(400);
    expect([...store.keys()].some((k) => k.startsWith('publicRecipes/'))).toBe(false);
  });

  it("says so when the recipe hasn't reached the server", async () => {
    expect((await publish({ recipeId: 'missing' })).status).toBe(404);
  });

  it('refuses ids that are not plain doc ids', async () => {
    expect((await publish({ bistroId: '../users' })).status).toBe(400);
  });
});

describe('GET /api/public-recipe', () => {
  it('serves the recipe to anyone, without signing in, never with the sharer', async () => {
    const { body: { token } } = await publish();
    getUser.mockClear();

    const r = await call('GET', { query: { token } });

    expect(getUser).not.toHaveBeenCalled();
    expect(r.status).toBe(200);
    expect(r.body.recipe).toMatchObject({ title: 'Soup', source: 'BBC', sourceUrl: 'https://www.bbc.co.uk/food/soup' });
    expect(JSON.stringify(r.body)).not.toMatch(/u1|cook@example|Cook|b1/);
    expect(r.headers).toContainEqual(['X-Robots-Tag', 'noindex, nofollow']);
    expect(r.headers).toContainEqual(['Cache-Control', 'no-store']);
  });

  it('works on a fresh instance, where nobody has signed in yet', async () => {
    const { body: { token } } = await publish();
    admin.ready = false;
    expect((await call('GET', { query: { token } })).status).toBe(200);
  });

  it('shows edits straight away, without sharing again', async () => {
    const { body: { token } } = await publish();
    store.set('bistros/b1/recipes/r1', { ...recipe, title: 'Better soup' });
    expect((await call('GET', { query: { token } })).body.recipe.title).toBe('Better soup');
  });

  it('never serves the photos of the original page, even when one is still the cover', async () => {
    const { body: { token } } = await publish();
    const get = async () => (await call('GET', { query: { token } })).body.recipe;
    expect(await get()).toMatchObject({ coverImage: recipe.coverImage });
    expect(await get()).not.toHaveProperty('originalImage');

    store.set('bistros/b1/recipes/r1', { ...recipe, coverReplaced: undefined, pageCount: 2 });
    store.set('bistros/b1/recipes/r1/pages/2', { n: 2, dataUrl: 'data:image/jpeg;base64,AAAA' });
    expect(JSON.stringify(await get())).not.toContain('data:image');
    const page = await call('GET', { query: { token, page: '2' } });
    expect(JSON.stringify(page.body)).not.toContain('data:image');
  });

  it('answers unknown, malformed and stopped links with the same 404', async () => {
    const { body: { token } } = await publish();
    const unknown = await call('GET', { query: { token: 'A'.repeat(32) } });
    const malformed = await call('GET', { query: { token: 'nope' } });

    getUser.mockResolvedValue({ uid: 'u2', email: '', name: 'Other' });
    expect((await call('DELETE', { query: { bistroId: 'b1', recipeId: 'r1' } })).status).toBe(200);
    const stopped = await call('GET', { query: { token } });

    for (const r of [unknown, malformed, stopped]) {
      expect(r.status).toBe(404);
      expect(r.body).toEqual({ error: 'Not found' });
    }
  });

  it('stops serving, and drops the link, once the recipe is deleted', async () => {
    const { body: { token } } = await publish();
    store.delete('bistros/b1/recipes/r1');

    const r = await call('GET', { query: { token } });

    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: 'Not found' });
    expect(store.has(`publicRecipes/${token}`)).toBe(false);
  });

  it('rate-limits one caller', async () => {
    let last = 0;
    for (let i = 0; i <= PUBLIC_GET_LIMIT; i++) {
      last = (await call('GET', { query: { token: 'nope' }, ip: '198.51.100.7' })).status;
    }
    expect(last).toBe(429);
  });
});

describe('DELETE /api/public-recipe', () => {
  it('refuses someone who is not a member', async () => {
    const { body: { token } } = await publish();
    getUser.mockResolvedValue({ uid: 'stranger', email: '', name: 'X' });
    expect((await call('DELETE', { query: { bistroId: 'b1', recipeId: 'r1' } })).status).toBe(403);
    expect(store.has(`publicRecipes/${token}`)).toBe(true);
  });
});
