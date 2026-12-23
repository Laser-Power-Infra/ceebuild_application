import 'server-only';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { google, type drive_v3 } from 'googleapis';
import { serviceAccountEmailOf } from '@/lib/legacy/laserPurchaseSync';
import { prisma } from '@/lib/prisma';

/**
 * Google Drive file store (Puja 06-12-2026: "whatever uploads are done … saved directly under the Google Drive";
 * Drive only, through a Google service account).
 *
 * Environment (never in the repo / a prompt / a log):
 *   FILE_STORE=drive                 switch every upload / read to Drive
 *   GOOGLE_DRIVE_SA_KEY              the service-account JSON key (raw JSON or base64 of it)
 *   DRIVE_ROOT_FOLDER_ID             id of the Ceebuild uploads folder – it must be in a SHARED drive (a service account
 *                                    has no storage of its own), with the service account added as Content manager.
 *
 * Every app file keeps its key (e.g. "rm-receipts/lq2x_tc.pdf"). On Drive the file sits in a sub-folder named after the
 * first part of the key ("rm-receipts") under the root and carries sha1(key) in appProperties.cbk (Drive allows 124 bytes
 * per property, keys can be longer) and the full key in its description; the file name is the last part of the key.
 */

const env = process.env;
export const DRIVE_ROOT = env.DRIVE_ROOT_FOLDER_ID || '';
export const driveConfigured = !!(env.GOOGLE_DRIVE_SA_KEY && DRIVE_ROOT);

let api: drive_v3.Drive | null = null;
function saKey(): { client_email: string; private_key: string } {
  const raw = env.GOOGLE_DRIVE_SA_KEY as string;
  const json = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  return JSON.parse(json) as { client_email: string; private_key: string };
}
function drive(): drive_v3.Drive {
  if (!driveConfigured) throw new Error('Google Drive is not configured (GOOGLE_DRIVE_SA_KEY / DRIVE_ROOT_FOLDER_ID missing).');
  if (api) return api;
  const key = saKey();
  const auth = new google.auth.JWT({ email: key.client_email, key: key.private_key, scopes: ['https://www.googleapis.com/auth/drive'] });
  api = google.drive({ version: 'v3', auth });
  return api;
}

/**
 * Reading a file shared with the service account (rule 245: the Laser Google Sheet) needs only the key – no
 * DRIVE_ROOT_FOLDER_ID. Read-only scope. The key never leaves this module; callers get a short-lived access token and
 * the account's e-mail address (to tell the user whom to share a file with).
 */
export const serviceAccountConfigured = () => !!env.GOOGLE_DRIVE_SA_KEY;
export const serviceAccountEmail = () => (serviceAccountConfigured() ? serviceAccountEmailOf(env.GOOGLE_DRIVE_SA_KEY) : null);
let readAuth: InstanceType<typeof google.auth.JWT> | null = null;
export async function serviceAccountReadToken(): Promise<string> {
  if (!serviceAccountConfigured()) throw new Error('Google service account not configured (GOOGLE_DRIVE_SA_KEY missing).');
  if (!readAuth) {
    const key = saKey();
    readAuth = new google.auth.JWT({ email: key.client_email, key: key.private_key, scopes: ['https://www.googleapis.com/auth/drive.readonly'] });
  }
  const t = await readAuth.getAccessToken();
  if (!t.token) throw new Error('Google service account sign-in gave no access token.');
  return t.token;
}

/**
 * Google Sheets read + write (rule 251: the app fills its own columns of the BOM Register sheet, shared with the
 * service account as Editor). Scope spreadsheets only – no Drive access.
 */
let sheetsAuth: InstanceType<typeof google.auth.JWT> | null = null;
export async function serviceAccountSheetsToken(): Promise<string> {
  if (!serviceAccountConfigured()) throw new Error('Google service account not configured (GOOGLE_DRIVE_SA_KEY missing).');
  if (!sheetsAuth) {
    const key = saKey();
    sheetsAuth = new google.auth.JWT({ email: key.client_email, key: key.private_key, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  }
  const t = await sheetsAuth.getAccessToken();
  if (!t.token) throw new Error('Google service account sign-in gave no access token.');
  return t.token;
}

const ALL = { supportsAllDrives: true } as const;
const LIST = { supportsAllDrives: true, includeItemsFromAllDrives: true, corpora: 'allDrives' } as const;
const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

/** sha1 of the app key – the Drive lookup value. */
export const keyHash = (key: string) => createHash('sha1').update(key).digest('hex');

/** Key → Drive file id (cache; a key is written once and never moved). */
const idCache = new Map<string, string>();
const folderCache = new Map<string, Promise<string>>();

/** Sub-folder for the key's first part ("rm-receipts"), created once under the root. */
function folderFor(key: string): Promise<string> {
  const name = key.includes('/') ? key.split('/')[0] : '_root';
  let p = folderCache.get(name);
  if (!p) {
    p = (async () => {
      const d = drive();
      const found = await d.files.list({ ...LIST, q: `'${q(DRIVE_ROOT)}' in parents and name = '${q(name)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`, fields: 'files(id)', pageSize: 1 });
      const id = found.data.files?.[0]?.id;
      if (id) return id;
      const made = await d.files.create({ ...ALL, requestBody: { name, mimeType: 'application/vnd.google-apps.folder', parents: [DRIVE_ROOT] }, fields: 'id' });
      return made.data.id as string;
    })();
    p.catch(() => folderCache.delete(name));
    folderCache.set(name, p);
  }
  return p;
}

/** Drive file id of an app key, or null when the key is not on Drive. */
export async function driveIdOf(key: string): Promise<string | null> {
  const hit = idCache.get(key);
  if (hit) return hit;
  // The link kept in the database (file_links, 23-12-2026) – no Drive search needed.
  const saved = await savedDriveId(key);
  if (saved) {
    idCache.set(key, saved);
    return saved;
  }
  const r = await drive().files.list({ ...LIST, q: `appProperties has { key='cbk' and value='${keyHash(key)}' } and trashed = false`, fields: 'files(id)', pageSize: 1 });
  const id = r.data.files?.[0]?.id ?? null;
  if (id) {
    idCache.set(key, id);
    void saveDriveLink(key, id, null, null); // older file: its link goes into file_links too
  }
  return id;
}

/** file_links: app file key → Drive file id + link (Puja 23-12-2026: the file on Drive, only its link in the database). */
async function savedDriveId(key: string): Promise<string | null> {
  const r = await prisma.$queryRaw<{ id: string }[]>`SELECT drive_file_id AS id FROM file_links WHERE key = ${key}`.catch(() => []);
  return r[0]?.id ?? null;
}

export async function saveDriveLink(key: string, id: string, contentType: string | null, sizeBytes: number | null): Promise<void> {
  const link = `https://drive.google.com/file/d/${id}/view`;
  await prisma.$executeRaw`INSERT INTO file_links (key, drive_file_id, drive_link, content_type, size_bytes)
    VALUES (${key}, ${id}, ${link}, ${contentType}, ${sizeBytes})
    ON CONFLICT (key) DO UPDATE SET drive_file_id = EXCLUDED.drive_file_id, drive_link = EXCLUDED.drive_link,
      content_type = COALESCE(EXCLUDED.content_type, file_links.content_type), size_bytes = COALESCE(EXCLUDED.size_bytes, file_links.size_bytes), updated_at = now()`
    .then(() => undefined)
    .catch((e) => console.warn('[drive] link not saved in file_links:', key, (e as Error).message));
}

/** Saves the file under its key (a second save of the same key replaces the content). */
export async function drivePut(key: string, body: Buffer | Uint8Array, contentType: string): Promise<string> {
  const d = drive();
  const media = { mimeType: contentType || 'application/octet-stream', body: Readable.from(Buffer.from(body)) };
  const existing = await driveIdOf(key);
  if (existing) {
    await d.files.update({ ...ALL, fileId: existing, media });
    await saveDriveLink(key, existing, contentType || null, body.length);
    return existing;
  }
  const parent = await folderFor(key);
  const name = key.split('/').pop() || key;
  const r = await d.files.create({ ...ALL, requestBody: { name, parents: [parent], appProperties: { cbk: keyHash(key) }, description: key }, media, fields: 'id' });
  const id = r.data.id as string;
  idCache.set(key, id);
  await shareAnyoneWithLink(id);
  await saveDriveLink(key, id, contentType || null, body.length);
  return id;
}

/**
 * Every upload is "anyone with the link can view" (Puja 06-12-2026, so a link opens without a Google sign-in / app
 * connection). View only, never edit. A shared drive that forbids sharing outside the organisation refuses it: the file
 * is still saved and the refusal is logged once.
 */
let shareWarned = false;
export async function shareAnyoneWithLink(fileId: string): Promise<boolean> {
  try {
    await drive().permissions.create({ ...ALL, fileId, requestBody: { type: 'anyone', role: 'reader', allowFileDiscovery: false } });
    return true;
  } catch (e) {
    if (!shareWarned) console.warn('[drive] anyone-with-link sharing refused (check the shared drive sharing settings):', (e as Error).message);
    shareWarned = true;
    return false;
  }
}

/** Reads the file by key; null when it is not on Drive. */
export async function driveGet(key: string): Promise<{ body: Uint8Array; contentType: string } | null> {
  const id = await driveIdOf(key);
  if (!id) return null;
  const d = drive();
  // A Drive file deleted / not shared with the app account (404 / 403) = not found here, so the S3 copy is tried and the
  // drawing page says "file missing" instead of failing (Puja 08-12-2026).
  let meta, data;
  try {
    [meta, data] = await Promise.all([
    d.files.get({ ...ALL, fileId: id, fields: 'mimeType' }),
    d.files.get({ ...ALL, fileId: id, alt: 'media' }, { responseType: 'arraybuffer' }),
    ]);
  } catch (e) {
    const code = Number((e as { code?: unknown; status?: unknown }).code ?? (e as { status?: unknown }).status);
    if (code === 404 || code === 403) {
      console.error(`[drive] ${key}: ${code} – treated as missing`);
      return null;
    }
    throw e;
  }
  return { body: new Uint8Array(data.data as ArrayBuffer), contentType: meta.data.mimeType || 'application/octet-stream' };
}

/** Link to open the file in Drive (for Admin / reports). */
export async function driveLink(key: string): Promise<string | null> {
  const id = await driveIdOf(key);
  return id ? `https://drive.google.com/file/d/${id}/view` : null;
}
