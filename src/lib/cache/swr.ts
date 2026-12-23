/**
 * In-memory "stale while revalidate" cache for heavy server reads (speed 23-12-2026: Home took ~85 s on Neon – the
 * cockpit read 753 queries incl. whole Tally tables, "Gaps to fix" 800). The first call waits; afterwards the last
 * answer comes back at once, and when it is older than `freshMs` one refresh runs in the background. Older than
 * `maxMs` (or never loaded) = the caller waits for a fresh read. Per server process; never shared between users of
 * different access – put the access level in the key.
 */
type Entry = { at: number; has: boolean; val: unknown; p: Promise<unknown> | null };
const store = new Map<string, Entry>();

function refresh<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const e = store.get(key) ?? { at: 0, has: false, val: undefined, p: null };
  if (e.p) return e.p as Promise<T>;
  const p = fn().then(
    (v) => {
      store.set(key, { at: Date.now(), has: true, val: v, p: null });
      return v;
    },
    (err) => {
      e.p = null;
      throw err;
    },
  );
  e.p = p;
  store.set(key, e);
  return p;
}

export async function swr<T>(key: string, fn: () => Promise<T>, freshMs = 10 * 60_000, maxMs = 60 * 60_000): Promise<T> {
  const e = store.get(key);
  const age = e ? Date.now() - e.at : Infinity;
  if (e?.has && age <= maxMs) {
    if (age > freshMs && !e.p) refresh(key, fn).catch((err) => console.warn(`[cache] ${key} refresh failed: ${(err as Error)?.message ?? err}`));
    return e.val as T;
  }
  return refresh(key, fn);
}

/** Drop cached answers whose key starts with `prefix` (after a change the screen must show at once). */
export function swrForget(prefix: string): void {
  for (const k of store.keys()) if (k.startsWith(prefix)) store.delete(k);
}
