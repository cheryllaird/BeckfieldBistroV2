// A small in-memory Firestore for the public-link handlers' tests: docs keyed by
// path, with just the calls those handlers make.

type Doc = Record<string, unknown>;
export const store = new Map<string, Doc>();

const ref = (path: string) => ({
  path,
  id: path.split('/').pop()!,
  collection: (name: string) => col(`${path}/${name}`),
  get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
  create: async (data: Doc) => {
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

function col(path: string): { doc: (id: string) => ReturnType<typeof ref> } & ReturnType<typeof query> {
  return { doc: (id) => ref(`${path}/${id}`), ...query(path, []) };
}

export const fakeDb = {
  collection: (name: string) => col(name),
  // Applies the field mask, as Firestore does.
  getAll: async (r: { path: string }, { fieldMask }: { fieldMask: string[] }) => {
    const doc = store.get(r.path);
    const data = Object.fromEntries(Object.entries(doc ?? {}).filter(([k]) => fieldMask.includes(k)));
    return [{ exists: !!doc, data: () => data }];
  },
};
