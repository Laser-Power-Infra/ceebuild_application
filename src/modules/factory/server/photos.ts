import 'server-only';
import { randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { cleanFileName, putObject, s3Configured } from '@/lib/s3';
import { GEMINI_MAX_INLINE_BYTES, geminiConfigured, geminiVia, N8N_MAX_INLINE_BYTES } from '@/lib/gemini';
import { sha256 } from '@/lib/accounts/aiCache';
import { accountsAiJson } from '@/lib/accounts/ai';
import { mergePrefill, normaliseRead, PHOTO_READ_PROMPT, PHOTO_READ_SCHEMA, prefillFields, readSummary, type PhotoKind, type PhotoRead, type PhotoReadRaw } from '@/lib/factory/photoRead';
import { AI_READ_TIMEOUT_MS, aiReadPlan, checkUpload, readFailNote, SAVED_NOT_READ, UPLOAD_MAX_BYTES, withTimeLimit } from '@/lib/factory/uploadFile';

/**
 * "Add photos" (Puja 06-12-2026) on RM inward and galvanising OUT / IN challans: each photo goes to S3, is read once
 * (one lite AI call per file, cached by its sha256 in acc_ai_cache – the same photo is never read twice) and the read
 * values come back as a form pre-fill for the user to confirm. The photo row is kept in factory_photos (migration
 * 20261210190000; before it is applied the upload and read still work, the row is skipped) and logged in edit_logs.
 * Puja 10-12-2026 (factory could not upload PDFs / kanta slips): PDF or photo up to 20 MB; the AI read never stops the
 * upload – not set up / failed / n8n down / no answer within 20 s = the file is still stored and "Saved – could not read
 * automatically, enter the values" (src/lib/factory/uploadFile.ts).
 */

const READ_PURPOSE = 'factory_photo_read';

/** Checked upload (type + size) as a buffer; a UserError with the plain reason otherwise. */
export async function uploadBuffer(f: File): Promise<{ buf: Buffer; hash: string; mime: string }> {
  const c = checkUpload(f);
  if (!c.ok) throw new UserError(c.error);
  const buf = Buffer.from(await f.arrayBuffer());
  return { buf, hash: sha256(buf), mime: c.mime };
}

/**
 * Upload routes that stage one file and return its key (RM receipt files: mill TC, invoice, material photos; QA
 * records – Puja 10-12-2026 "TC not added"): the same rules as the factory boxes – PDF or photo up to 20 MB (type by
 * extension, else by the browser), a plain sentence on every failure (store down included) for the box to show.
 */
export async function storeStagedUpload(form: FormData | null, prefix: string): Promise<{ status: number; body: { key?: string; name?: string; error?: string } }> {
  if (!s3Configured) return { status: 503, body: { error: 'File storage is not set up on this server – the file cannot be kept.' } };
  const file = form?.get('file');
  if (!file || typeof file === 'string') return { status: 400, body: { error: 'No file was received – choose it again.' } };
  const c = checkUpload(file);
  if (!c.ok) return { status: file.size > UPLOAD_MAX_BYTES ? 413 : 415, body: { error: c.error } };
  const name = (file.name || 'file').slice(0, 200);
  const key = `${prefix}/${randomBytes(8).toString('hex')}_${Date.now().toString(36)}_${cleanFileName(name)}`;
  try {
    await putObject(key, Buffer.from(await file.arrayBuffer()), c.mime);
  } catch (e) {
    console.error('[upload] store failed', key, (e as Error)?.message);
    return { status: 502, body: { error: `${name}: the file could not be stored (file store not reachable) – try again in a minute.` } };
  }
  return { status: 200, body: { key, name } };
}

/**
 * The file in the file store under `prefix/<hash>.<ext>` (content-addressed: the same file is stored once). null key =
 * no store set up on this server (dev); a store that is set up but fails is a UserError (the user must try again).
 */
export async function storeFactoryFile(prefix: string, f: { name: string; buf: Buffer; hash: string; mime: string }): Promise<string | null> {
  if (!s3Configured) return null;
  const ext = (f.name.match(/\.([a-z0-9]+)$/i)?.[1] ?? f.mime.split('/')[1] ?? 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const key = `${prefix}/${f.hash.slice(0, 24)}.${ext}`;
  try {
    await putObject(key, f.buf, f.mime);
  } catch (e) {
    console.error('[factory upload] store failed', key, (e as Error)?.message);
    throw new UserError(`${f.name}: the file could not be stored (file store not reachable) – try again in a minute.`);
  }
  return key;
}

/**
 * One cached lite AI read of a stored file, never longer than AI_READ_TIMEOUT_MS and never throwing: no read = a note
 * "Saved – could not read automatically, enter the values (…)". A read that finishes after the time limit is still
 * cached by file hash, so the same file attached again is filled at once.
 */
export async function readFactoryFile(f: { name: string; buf: Buffer; hash: string; mime: string }): Promise<{ read: PhotoRead | null; cached: boolean; note: string | null }> {
  const via = geminiVia();
  const plan = aiReadPlan({ mime: f.mime, sizeBytes: f.buf.length, aiConfigured: geminiConfigured(), maxReadBytes: via === 'key' ? GEMINI_MAX_INLINE_BYTES : N8N_MAX_INLINE_BYTES });
  if (!plan.read) return { read: null, cached: false, note: plan.note };
  const r = await withTimeLimit(
    accountsAiJson<PhotoReadRaw>({ purpose: READ_PURPOSE, hash: f.hash, files: [{ name: f.name, mimeType: f.mime, data: f.buf }], prompt: PHOTO_READ_PROMPT, schema: PHOTO_READ_SCHEMA, lite: true, guardPurpose: READ_PURPOSE, timeoutMs: AI_READ_TIMEOUT_MS - 2_000 }),
    AI_READ_TIMEOUT_MS,
  );
  if (!r.ok) return { read: null, cached: false, note: readFailNote(r) };
  try {
    return { read: normaliseRead(r.value.data), cached: r.value.cached, note: null };
  } catch (e) {
    return { read: null, cached: false, note: readFailNote({ timedOut: false, error: (e as Error)?.message ?? 'unreadable answer' }) };
  }
}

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
  if (!list.length) throw new UserError('Choose a photo or PDF of the challan or weighbridge slip.');
  if (list.length > 6) throw new UserError('Up to 6 files at a time.');
  const ref = refKey.slice(0, 60);
  // Every file is checked (type + size) before any is stored, so a bad one never leaves half a batch saved.
  for (const f of list) {
    const c = checkUpload(f);
    if (!c.ok) throw new UserError(c.error);
  }
  const canStore = await tableReady();
  const out: PhotoResult[] = [];
  for (const f of list) {
    const up = { name: f.name, ...(await uploadBuffer(f)) };
    const hash = up.hash;
    // 1. File to the file store (content-addressed: the same photo is stored once).
    const key = await storeFactoryFile(`factory-photos/${kind.toLowerCase()}`, up);
    // 2. One lite AI read per file, cached by hash – never stops the upload (time limit 20 s).
    const { read, cached, note } = await readFactoryFile(up);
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
    message: `${out.length} file(s) added${out.some((p) => !p.url) ? ' (file storage not set up on this server – not kept)' : ''}. ${n ? `${n} field(s) read – check them against the photo, then save.` : `${SAVED_NOT_READ} below, then save.`}`,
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
