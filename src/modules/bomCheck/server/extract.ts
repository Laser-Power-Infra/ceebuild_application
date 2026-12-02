import 'server-only';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { geminiConfigured, geminiJson, geminiMimeOf } from '@/lib/gemini';
import { CAPTURE_PROMPT, CAPTURE_SCHEMA, normaliseCapture } from '@/lib/drawingCapture/capture';
import type { CaptureResult } from '@/lib/drawingCapture/types';
import { readAiServiceStatus } from '@/lib/ai/serviceStatusDb';

// AI reading of a drawing / GTP, cached by the file's SHA-256 (Puja 01-12-2026: the same drawing is
// never read twice). Used by the offer-stage drawing capture and by the BOM check (C4 / C5 / C8).

export const sha256 = (b: Buffer | Uint8Array) => createHash('sha256').update(b).digest('hex');

export async function cachedReading(hash: string): Promise<{ capture: CaptureResult; model: string | null } | null> {
  const row = await prisma.drawingAiExtract.findUnique({ where: { sha256: hash } });
  return row ? { capture: normaliseCapture(row.capture), model: row.model } : null;
}

/** Is the AI usable now? (configured, and the mail reading has not been failing for credits / quota). */
export async function aiAvailable(): Promise<{ ok: boolean; reason: string | null }> {
  if (!geminiConfigured()) return { ok: false, reason: 'AI (Gemini) is not set up on this server' };
  const s = await readAiServiceStatus().catch(() => null);
  if (s?.down) return { ok: false, reason: s.reason ?? 'AI service down' };
  return { ok: true, reason: null };
}

/**
 * The reading of a file: from the cache, else ONE AI call (stored in the cache). Throws when the AI
 * fails; `allowAi: false` returns null on a cache miss (dry runs).
 */
export async function readDrawing(
  file: { name: string; mimeType?: string | null; bytes: Buffer; s3Key?: string | null },
  by: string,
  opts: { allowAi: boolean },
): Promise<{ capture: CaptureResult; model: string | null; cached: boolean; hash: string } | null> {
  const hash = sha256(file.bytes);
  const hit = await cachedReading(hash);
  if (hit) return { ...hit, cached: true, hash };
  if (!opts.allowAi) return null;
  const mime = file.mimeType || geminiMimeOf(file.name) || 'application/pdf';
  const { data, model } = await geminiJson<unknown>({ files: [{ mimeType: mime, data: file.bytes, name: file.name }], prompt: CAPTURE_PROMPT, schema: CAPTURE_SCHEMA, timeoutMs: 240_000, thinkingBudget: 2048, purpose: 'bom_check_capture' });
  const capture = normaliseCapture(data);
  await storeReading(hash, { name: file.name, mimeType: mime, s3Key: file.s3Key ?? null }, model, capture, by);
  return { capture, model, cached: false, hash };
}

export async function storeReading(hash: string, f: { name: string; mimeType: string | null; s3Key: string | null }, model: string | null, capture: CaptureResult, by: string) {
  await prisma.drawingAiExtract.upsert({
    where: { sha256: hash },
    create: { sha256: hash, fileName: f.name.slice(0, 255), s3Key: f.s3Key, mimeType: f.mimeType, model, capture: capture as unknown as Prisma.InputJsonValue, createdByName: by },
    update: {},
  });
}
