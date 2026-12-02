import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { geminiConfigured, geminiJson, getGeminiLiteModel } from '@/lib/gemini';
import { aiCacheKey } from '@/lib/drawingValidation/prompts';

// Thin guard over the existing Gemini helper (there is no src/lib/ai/guard.ts in this base): one text-only
// lite-model call per distinct input, cached in drawing_ai_cache by input hash (never asked twice); AI off
// in the settings or not configured = null, and the caller falls back to the form / plain letter.

export type AiPurpose = 'INTERPRET' | 'CONSOLIDATE' | 'MAP_REPLY';

export async function guardedAiCall<T>(opts: { purpose: AiPurpose; input: unknown; prompt: string; schema: object; enabled: boolean }): Promise<{ data: T; cacheId: number; cached: boolean } | null> {
  const inputHash = aiCacheKey(opts.purpose, opts.input);
  const hit = await prisma.drawingAiCache.findUnique({ where: { inputHash } });
  if (hit) return { data: hit.output as T, cacheId: hit.id, cached: true };
  if (!opts.enabled || !geminiConfigured()) return null;
  try {
    const r = await geminiJson<T>({ files: [], prompt: opts.prompt, schema: opts.schema, model: getGeminiLiteModel(), maxOutputTokens: 2048, timeoutMs: 60_000 });
    const row = await prisma.drawingAiCache.upsert({
      where: { inputHash },
      create: { purpose: opts.purpose, inputHash, output: r.data as unknown as Prisma.InputJsonValue, model: r.model },
      update: {},
    });
    return { data: r.data, cacheId: row.id, cached: false };
  } catch (e) {
    console.error('[drawing validation AI]', opts.purpose, (e as Error).message);
    return null;
  }
}
