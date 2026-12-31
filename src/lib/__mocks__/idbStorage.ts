// In-memory stand-in for lib/idbStorage, picked up by
// `vi.mock('.../lib/idbStorage')`, so the persisted store runs without IndexedDB.
const data = new Map<string, string>();

export const idbStorage = {
  getItem: async (key: string) => data.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    data.set(key, value);
  },
  removeItem: async (key: string) => {
    data.delete(key);
  },
};

export const idbGetMany = async (keys: string[]) => keys.map((key) => data.get(key) ?? null);

export const idbUpdate = async (
  key: string,
  decide: (current: string | null) => Record<string, string>,
) => {
  for (const [k, value] of Object.entries(decide(data.get(key) ?? null))) data.set(k, value);
};
