// Lives in api/_tests/ (not beside the handler) because Vercel deploys every
// file directly in api/ as a function, tests included, and the plan's
// function limit is already reached.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// A small in-memory Firestore: docs keyed by path, with just the calls
// delete-account makes. recursiveDelete removes a doc and everything under it,
// as the Admin SDK does.
const store = vi.hoisted(() => new Map<string, Record<string, unknown>>());

const fakeDb = vi.hoisted(() => {
  const ref = (path: string) => ({
    path,
    id: path.split('/').pop()!,
    collection: (name: string) => col(`${path}/${name}`),
    get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
    set: async (data: Record<string, unknown>) => void store.set(path, { ...store.get(path), ...data }),
    update: async (data: Record<string, unknown>) => void store.set(path, { ...store.get(path), ...data }),
    delete: async () => void store.delete(path),
  });
  const children = (path: string) =>
    [...store.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes('/'));
  const col = (path: string) => ({
    doc: (id: string) => ref(`${path}/${id}`),
    where: (field: string, op: string, value: unknown) => ({
      select() {
        return this;
      },
      get: async () => {
        const docs = children(path)
          .filter((k) => {
            const v = store.get(k)?.[field];
            return op === 'array-contains' ? Array.isArray(v) && v.includes(value) : v === value;
          })
          .map((k) => ({ id: ref(k).id, ref: ref(k), data: () => store.get(k) }));
        return { docs, size: docs.length };
      },
    }),
  });
  return {
    collection: (name: string) => col(name),
    recursiveDelete: async (r: { path: string }) => {
      for (const k of [...store.keys()]) if (k === r.path || k.startsWith(`${r.path}/`)) store.delete(k);
    },
  };
});

const getUser = vi.fn();
vi.mock('../_utils/auth.js', () => ({ getUser: (req: VercelRequest) => getUser(req) }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => fakeDb,
  FieldValue: { delete: () => undefined, arrayRemove: () => [] },
}));
const deleteUser = vi.fn(async () => {});
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ deleteUser }) }));

import handler from '../delete-account';

function call() {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  const req = { method: 'POST', headers: { authorization: 'Bearer t' }, body: {} } as unknown as VercelRequest;
  return handler(req, res as unknown as VercelResponse).then(() => res);
}

beforeEach(() => {
  store.clear();
  deleteUser.mockClear();
  getUser.mockResolvedValue({ uid: 'u1', email: '', name: 'Cook', authTime: Math.floor(Date.now() / 1000) });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('delete-account', () => {
  it("removes the user's recipes and every page of a multi-page photo import (ADR 0026)", async () => {
    store.set('bistros/u1', { ownerUid: 'u1', memberUids: ['u1'] });
    store.set('bistros/u1/recipes/r1', { title: 'Pie', pageCount: 3 });
    store.set('bistros/u1/recipes/r1/pages/2', { n: 2, dataUrl: 'p2' });
    store.set('bistros/u1/recipes/r1/pages/3', { n: 3, dataUrl: 'p3' });
    store.set('users/u1/recipes/r0/pages/2', { n: 2, dataUrl: 'legacy' });
    // Another account's library is left alone.
    store.set('bistros/u2/recipes/r9/pages/2', { n: 2, dataUrl: 'theirs' });

    const res = await call();

    expect(res.status).toHaveBeenCalledWith(200);
    expect([...store.keys()]).toEqual(['bistros/u2/recipes/r9/pages/2']);
    expect(deleteUser).toHaveBeenCalledWith('u1');
  });

  it('removes public links the user made, and those showing their own bistro (ADR 0028)', async () => {
    store.set('bistros/u1', { ownerUid: 'u1', memberUids: ['u1'] });
    store.set('publicRecipes/made', { fromUid: 'u1', bistroId: 'b2', recipeId: 'r1' });
    store.set('publicRecipes/ownBistro', { fromUid: 'u3', bistroId: 'u1', recipeId: 'r2' });
    store.set('publicRecipes/theirs', { fromUid: 'u3', bistroId: 'b2', recipeId: 'r3' });

    const res = await call();

    expect(res.status).toHaveBeenCalledWith(200);
    expect([...store.keys()]).toEqual(['publicRecipes/theirs']);
  });
});
