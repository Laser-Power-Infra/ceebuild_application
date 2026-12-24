import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Speed 24-12-2026 (Neon ≈ 85 ms a round trip): one read of the drawing LIBRARY (approved drawings master, approved-via
 * map, library drawing nos.) shared by every order of one list build, in place of one read per order (and per helper).
 * Only inside withReadMemo(…) and only for app-pool reads (never inside a transaction); outside it every call reads
 * fresh as before. A failed read is not kept. Values are shared: callers must not change them.
 */
const store = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

export function withReadMemo<T>(fn: () => Promise<T>): Promise<T> {
  return store.getStore() ? fn() : store.run(new Map(), fn);
}

export function memoRead<T>(key: string, load: () => Promise<T>): Promise<T> {
  const m = store.getStore();
  if (!m) return load();
  let p = m.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load();
    m.set(key, p);
    p.catch(() => m.delete(key));
  }
  return p;
}
