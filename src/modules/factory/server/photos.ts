import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { cleanFileName, putObject, s3Configured } from '@/lib/s3';
import { geminiConfigured, geminiMimeOf } from '@/lib/gemini';
import { sha256 } from '@/lib/accounts/aiCache';
import { accountsAiJson } from '@/lib/accounts/ai';
import { mergePrefill, normaliseRead, PHOTO_READ_PROMPT, PHOTO_READ_SCHEMA, prefillFields, readSummary, type PhotoKind, type PhotoRead, type PhotoReadRaw } from '@/lib/factory/photoRead';

/**
 * "Add photos" (Puja 06-12-2026) on RM inward and galvanising OUT / IN challans: each photo goes to S3, is read once
 * (one lite AI call per file, cached by its sha256 in acc_ai_cache – the same photo is never read twice) and the read
 * values come back as a form pre-fill for the user to confirm. The photo row is kept in factory_photos (migration
 * 20261210190000; before it is applied the upload and read still work, the row is skipped) and logged in edit_logs.
 */

const MAX_BYTES = 12 * 1024 * 1024;
const READ_PURPOSE = 'factory_photo_read';

export interface PhotoResult {
  fileName: string;
  url: string | null;
  read: PhotoRead | null;
  summary: string;
  cached: boolean;
  note: string | null;
}

export interface AddPhotosResult {
  photos: PhotoResult[];
  prefill: Record<string, string>;
  message: string;
}

async function tableReady(): Promise<boolean> {
  const r = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('factory_photos') IS NOT NULL AS ok`.catch(() => [{ ok: false }]);
  return !!r[0]?.ok;
}

export async function addFactoryPhotos(kind: PhotoKind, refKey: string, files: File[], user: AuthUser): Promise<AddPhotosResult> {
  const list = files.filter((f) => f && f.size > 0);
  if (!list.length) throw new UserError('Choose a photo of the challan or weighbridge slip.');
  if (list.length > 6) throw new UserError('Up to 6 photos at a time.');
  const ref = refKey.slice(0, 60);
  const canStore = await tableReady();
  const out: PhotoResult[] = [];
  for (const f of list) {
    if (f.size > MAX_BYTES) throw new UserError(`${f.name}: the photo is over 12 MB – take it again at a lower size.`);
    const buf = Buffer.from(await f.arrayBuffer());
    const hash = sha256(buf);
    const mime = geminiMimeOf(f.name) ?? (f.type.startsWith('image/') || f.type === 'application/pdf' ? f.type : null);
    // 1. File to S3 (content-addressed: the same photo is stored once).
    let key: string | null = null;
    if (s3Configured) {
      const ext = (f.name.match(/\.([a-z0-9]+)$/i)?.[1] ?? (mime?.split('/')[1] ?? 'bin')).toLowerCase();
      key = `factory-photos/${kind.toLowerCase()}/${hash.slice(0, 24)}.${ext}`;
      await putObject(key, buf, mime ?? 'application/octet-stream').catch(() => {
        key = null;
      });
    }
    // 2. One lite AI read per file, cached by hash.
    let read: PhotoRead | null = null;
    let cached = false;
    let note: string | null = null;
    if (!mime) note = 'not an image / PDF – not read';
    else if (!geminiConfigured()) note = 'AI reading is not set up – enter the values by hand';
    else {
      try {
        const r = await accountsAiJson<PhotoReadRaw>({ purpose: READ_PURPOSE, hash, files: [{ name: f.name, mimeType: mime, data: buf }], prompt: PHOTO_READ_PROMPT, schema: PHOTO_READ_SCHEMA, lite: true, guardPurpose: READ_PURPOSE });
        read = normaliseRead(r.data);
        cached = r.cached;
      } catch (e) {
        note = `could not be read: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
      }
    }
    const summary = read ? readSummary(read) : note ?? '–';
    // 3. Photo row + edit log.
    let rowId = 0;
    if (canStore) {
      const rows = await prisma
        .$queryRaw<{ id: number }[]>(Prisma.sql`INSERT INTO factory_photos (kind, ref_key, s3_key, file_name, file_hash, ai_read, ai_note, created_by)
          VALUES (${kind}, ${ref}, ${key}, ${f.name.slice(0, 200)}, ${hash}, ${read ? JSON.stringify(read) : null}::jsonb, ${cached ? 'read from cache (same photo before)' : note}, ${user.name}) RETURNING id`)
        .catch(() => []);
      rowId = rows[0]?.id ?? 0;
    }
    await prisma.editLog
      .create({ data: { tableName: 'factory_photos', recordId: rowId, fieldName: `${kind} photo ${ref}`, oldValue: null, newValue: `${f.name}${key ? ` · ${key}` : ' · not stored (S3 not set up)'} · ${summary}`.slice(0, 2000), ...auditUser(user) } })
      .catch(() => null);
    out.push({ fileName: cleanFileName(f.name), url: key ? `/api/attachments/${encodeURIComponent(key)}` : null, read, summary, cached, note });
  }
  const prefill = mergePrefill(out.filter((p) => p.read).map((p) => prefillFields(kind, p.read!)));
  const n = Object.keys(prefill).length;
  return {
    photos: out,
    prefill,
    message: `${out.length} photo(s) added${out.some((p) => !p.url) ? ' (file storage not set up – not kept)' : ''}. ${n ? `${n} field(s) read – check them against the photo, then save.` : 'Nothing could be filled – enter the values by hand.'}`,
  };
}

export interface StoredPhoto { id: number; fileName: string; url: string | null; summary: string; at: string; by: string | null }

/** Photos already added for an entry (newest first). Empty before the migration. */
export async function listFactoryPhotos(kind: PhotoKind, refKey: string): Promise<StoredPhoto[]> {
  if (!(await tableReady())) return [];
  const rows = await prisma
    .$queryRaw<{ id: number; file_name: string; s3_key: string | null; ai_read: PhotoRead | null; ai_note: string | null; created_at: Date; created_by: string | null }[]>(
      Prisma.sql`SELECT id, file_name, s3_key, ai_read, ai_note, created_at, created_by FROM factory_photos WHERE kind = ${kind} AND ref_key = ${refKey.slice(0, 60)} ORDER BY id DESC LIMIT 20`,
    )
    .catch(() => []);
  return rows.map((r) => ({
    id: r.id,
    fileName: r.file_name,
    url: r.s3_key ? `/api/attachments/${encodeURIComponent(r.s3_key)}` : null,
    summary: r.ai_read ? readSummary(normaliseRead(r.ai_read as unknown as PhotoReadRaw)) : r.ai_note ?? '–',
    at: new Date(r.created_at).toISOString(),
    by: r.created_by,
  }));
}
