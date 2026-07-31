/**
 * Minimal `chrome` stand-in for unit tests.
 *
 * Importing this module installs the global as a side effect, and it must appear
 * **before** any module under test: `client.ts` reads
 * `chrome.runtime.getManifest()` at module scope, and ESM evaluates imports in
 * source order.
 */

type Store = Map<string, unknown>;

interface FakeArea {
  get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  clear(): Promise<void>;
}

function createArea(store: Store): FakeArea {
  return {
    async get(keys) {
      if (keys === undefined || keys === null) return Object.fromEntries(store);

      const wanted = Array.isArray(keys) ? keys : [keys];
      const result: Record<string, unknown> = {};
      for (const key of wanted) {
        if (store.has(key)) result[key] = store.get(key);
      }
      return result;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) store.set(key, value);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) store.delete(key);
    },
    async clear() {
      store.clear();
    },
  };
}

export const localStore: Store = new Map();
export const sessionStore: Store = new Map();

export function resetFakeChrome(): void {
  localStore.clear();
  sessionStore.clear();
}

const fakeChrome = {
  runtime: {
    getManifest: () => ({ version: '0.1.0-test' }),
  },
  storage: {
    local: createArea(localStore),
    session: createArea(sessionStore),
    onChanged: { addListener: () => {} },
  },
};

(globalThis as unknown as { chrome: unknown }).chrome = fakeChrome;
