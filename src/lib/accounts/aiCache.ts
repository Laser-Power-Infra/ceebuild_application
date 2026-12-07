// AI result cache for the Accounts area (pure core, tested): one AI call per uploaded file / pack, keyed by a
// content hash – the same file or the same pack facts are never sent twice.
import { createHash } from 'crypto';

export const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');

export interface AiCacheStore<T> {
  get(purpose: string, hash: string): Promise<{ result: T; model: string | null } | null>;
  put(purpose: string, hash: string, result: T, model: string | null): Promise<void>;
}

/**
 * Cached answer when present (cached = true), else one call whose answer is stored. Errors are never cached;
 * with `keep`, an answer it rejects (e.g. an empty read) is not cached either, so the next upload asks again.
 */
export async function withAiCache<T>(store: AiCacheStore<T>, purpose: string, hash: string, call: () => Promise<{ data: T; model: string | null }>, keep?: (data: T) => boolean): Promise<{ data: T; model: string | null; cached: boolean }> {
  const hit = await store.get(purpose, hash);
  if (hit && (!keep || keep(hit.result))) return { data: hit.result, model: hit.model, cached: true };
  const r = await call();
  if (!keep || keep(r.data)) await store.put(purpose, hash, r.data, r.model);
  return { data: r.data, model: r.model, cached: false };
}
