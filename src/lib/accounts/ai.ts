import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { geminiJson, getGeminiLiteModel, type GeminiFile } from '@/lib/gemini';
import { withAiCache, type AiCacheStore } from './aiCache';

/**
 * Thin AI wrapper of the Accounts area (LC copy reading, LC pack clause check). Every Accounts AI call goes
 * through accountsAiJson(): cached by content hash in acc_ai_cache (one call per file / pack, never twice).
 * The shared guard `guardedAiCall` (src/lib/ai/guard.ts) was not in this base; when it lands, switch the
 * `call` below to it – callers do not change.
 */
const store: AiCacheStore<unknown> = {
  async get(purpose, hash) {
    const r = await prisma.accAiCache.findUnique({ where: { purpose_fileHash: { purpose, fileHash: hash } } });
    return r ? { result: r.result, model: r.model } : null;
  },
  async put(purpose, hash, result, model) {
    await prisma.accAiCache.upsert({
      where: { purpose_fileHash: { purpose, fileHash: hash } },
      create: { purpose, fileHash: hash, result: result as Prisma.InputJsonValue, model },
      update: { result: result as Prisma.InputJsonValue, model },
    });
  },
};

export async function accountsAiJson<T>(o: { purpose: string; hash: string; files?: GeminiFile[]; prompt: string; schema: object; lite?: boolean; /** AI guard purpose (allow-list); default = the guard's generic one. */ guardPurpose?: string; /** Output token cap (default 8192); long statements need more. */ maxOutputTokens?: number; /** Cache the answer only when this returns true (default: always). */ keep?: (data: T) => boolean; /** Per-attempt time limit of the AI call (default 240 s). */ timeoutMs?: number }): Promise<{ data: T; model: string | null; cached: boolean }> {
  return withAiCache(store as AiCacheStore<T>, o.purpose, o.hash, () =>
    geminiJson<T>({ files: o.files ?? [], prompt: o.prompt, schema: o.schema, maxOutputTokens: o.maxOutputTokens ?? 8192, ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}), ...(o.lite ? { model: getGeminiLiteModel() } : {}), ...(o.guardPurpose ? { purpose: o.guardPurpose } : {}), ...(o.keep ? { cacheIf: (d: unknown) => o.keep!(d as T) } : {}) }),
    o.keep,
  );
}
