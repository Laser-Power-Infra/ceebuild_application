import 'server-only';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { geminiMimeOf } from '@/lib/gemini';
import { claudeConfigured } from '@/lib/ai/claudeRead';
import { claudeCapture } from '@/lib/ai/claudeCapture';
import { normaliseCapture } from '@/lib/drawingCapture/capture';
import type { CaptureResult } from '@/lib/drawingCapture/types';

// AI reading of a drawing / GTP, cached by the file's SHA-256 (Puja 01-12-2026: the same drawing is
// never read twice). Used by the offer-stage drawing capture and by the BOM check (C4 / C5 / C8).
// Claude only, inside the per-run cap (Minmoy 11-12-2026: no Gemini / n8n for the BOM).

export const sha256 = (b: Buffer | Uint8Array) => createHash('sha256').update(b).digest('hex');

export async function cachedReading(hash: string): Promise<{ capture: CaptureResult; model: string | null } | null> {
  const row = await prisma.drawingAiExtract.findUnique({ where: { sha256: hash } });
  return row ? { capture: normaliseCapture(row.capture), model: row.model } : null;
}

/** Is the AI usable now? (Claude key set on the server). */
export async function aiAvailable(): Promise<{ ok: boolean; reason: string | null }> {
  if (!claudeConfigured()) return { ok: false, reason: 'AI (Claude) is not set up on this server (CLAUDE_API_KEY)' };
  return { ok: true, reason: null };
}

/** File types Claude reads (PDF and images). */
const CLAUDE_TYPES = /^(application\/pdf|image\/(png|jpeg|gif|webp))$/;

/**
 * The reading of a file: from the cache, else ONE AI read (stored in the cache). Throws when the AI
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
  if (!CLAUDE_TYPES.test(mime)) throw new Error(`${file.name}: only PDF / PNG / JPG / GIF / WEBP drawings can be read`);
  const { capture, model } = await claudeCapture({ bytes: file.bytes, mimeType: mime, name: file.name }, { purpose: 'bom_check_capture', userName: by });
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
