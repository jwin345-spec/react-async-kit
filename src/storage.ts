/**
 * Synchronous key/value storage, shaped like the Web Storage API so `window.localStorage` and
 * `window.sessionStorage` satisfy it directly. Synchronous on purpose: the persisted state is read
 * during the first render, so a resumed operation renders as `pending` immediately instead of
 * flashing `idle` first.
 */
export interface StorageAdapter {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

/** A Map-backed adapter. Share one instance across mounts to simulate a page refresh in tests. */
export function createMemoryStorage(initial?: Record<string, string>): StorageAdapter {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

export interface WebStorageOptions {
  /** Prepended to every key, e.g. `'my-app:'`. Default `'react-async-kit:'`. */
  prefix?: string;
  /** Defaults to `window.localStorage`. */
  storage?: Storage;
}

/**
 * Wraps `localStorage` (or any `Storage`). If storage is unavailable or throws (server rendering,
 * blocked cookies, quota exceeded, some private browsing modes), it degrades to an in-memory
 * adapter for the rest of the session rather than crashing the component.
 */
export function createLocalStorage(options: WebStorageOptions = {}): StorageAdapter {
  const prefix = options.prefix ?? 'react-async-kit:';
  const fallback = createMemoryStorage();
  let backend: Storage | null = options.storage ?? resolveLocalStorage();

  const attempt = <R>(operation: (storage: Storage) => R, onFallback: () => R): R => {
    if (backend) {
      try {
        return operation(backend);
      } catch {
        backend = null;
      }
    }
    return onFallback();
  };

  return {
    getItem: (key) =>
      attempt(
        (s) => s.getItem(prefix + key),
        () => fallback.getItem(key),
      ),
    setItem: (key, value) => {
      attempt(
        (s) => {
          s.setItem(prefix + key, value);
        },
        () => {
          fallback.setItem(key, value);
        },
      );
    },
    removeItem: (key) => {
      attempt(
        (s) => {
          s.removeItem(prefix + key);
        },
        () => {
          fallback.removeItem(key);
        },
      );
    },
  };
}

function resolveLocalStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
