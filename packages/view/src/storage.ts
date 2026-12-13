// This browser's storage, for the page's small choices. A browser whose storage throws, such as
// one that blocks site data, still works: a read finds nothing, and a write is lost.

export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Keeps `value` under `key`. Undefined forgets the key. When storage throws, the write is lost. */
export function store(key: string, value: string | undefined): void {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage refused the write, so the choice is lost.
  }
}
