import 'server-only';
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { driveConfigured, driveGet, drivePut } from '@/lib/driveStore';
import { fileDbConfigured, fileDbDown, fileDbGet } from '@/lib/fileDb';
import { firstStored } from '@/lib/fileRead';

// The app's file store. Credentials come from the environment only (no fallback secrets).
//
// Puja 06-12-2026: uploads are saved in Google Drive ("Drive only, no S3", service account – src/lib/driveStore.ts).
// FILE_STORE=drive (with GOOGLE_DRIVE_SA_KEY + DRIVE_ROOT_FOLDER_ID) sends every upload to Drive; a read looks in Drive
// first and, while the old S3 files are being moved (job `drive-move`), falls back to S3. After the move S3_* can be
// removed from the environment and the app runs on Drive alone. Without FILE_STORE=drive the S3 store is used as before.
//
// Minmoy 08-12-2026: Neon instead of MinIO. With FILE_DB_URL set every upload goes to Neon (table app_files) and a
// read looks in Neon first; MinIO (S3_*) is only read for old files until the job `neon-move` has copied them all,
// then S3_* is removed from the server environment and MinIO is not used at all. A missing file = null (404), not 500.

const env = process.env;
export const S3_BUCKET = env.S3_BUCKET || 'ceebuild-docket';
const s3Ready = !!(env.S3_ACCESS_KEY && env.S3_SECRET_KEY);
export const useNeon = fileDbConfigured;
export const useDrive = !useNeon && env.FILE_STORE === 'drive' && driveConfigured;
/** Old files on Drive are still opened (Drive link / read) when Neon is the upload store. */
export const driveFiles = env.FILE_STORE === 'drive' && driveConfigured;
/** True when uploads can be stored (Neon, Drive or S3). Name kept: 64 callers check it. */
export const s3Configured = driveConfigured || useNeon || useDrive || s3Ready;

const client = s3Ready
  ? new S3Client({
      endpoint: env.S3_ENDPOINT_URL || 'http://192.168.1.190:8500',
      region: env.S3_REGION || 'us-east-1',
      credentials: { accessKeyId: env.S3_ACCESS_KEY as string, secretAccessKey: env.S3_SECRET_KEY as string },
      forcePathStyle: true,
    })
  : null;

export const cleanFileName = (name: string) => name.replace(/[^a-zA-Z0-9._-]/g, '_');
const NOT_SET = 'File storage is not configured (FILE_STORE=drive with GOOGLE_DRIVE_SA_KEY / DRIVE_ROOT_FOLDER_ID, or S3_ACCESS_KEY / S3_SECRET_KEY).';

/** Stores the file and returns its key, or null when no store is configured. Upload errors propagate. */
export async function archiveFile(prefix: string, fileName: string, body: Buffer, contentType: string): Promise<string | null> {
  if (!s3Configured) return null;
  const key = `${prefix}/${Date.now().toString(36)}_${cleanFileName(fileName)}`;
  await putObject(key, body, contentType);
  return key;
}

/** Uploads under an exact key. Throws when no store is configured. */
export async function putObject(key: string, body: Buffer, contentType: string): Promise<void> {
  // Puja 23-12-2026: every document goes to Google Drive; the database keeps only its link (file_links). The Neon file
  // store (bytes in a table) is never written again. Drive down = MinIO on the server LAN, so an upload never fails.
  if (driveConfigured) {
    try {
      await drivePut(key, body, contentType);
      return;
    } catch (e) {
      console.error('[file store] Drive write failed, falling back to MinIO:', key, (e as Error)?.message);
      if (!client) throw e;
    }
  }
  if (!client) throw new Error(NOT_SET);
  await client.send(new PutObjectCommand({ Bucket: S3_BUCKET, Key: key, Body: body, ContentType: contentType || 'application/octet-stream' }));
}

/** S3 read; a key that is not in the bucket (NoSuchKey / 404) = null, not an error (Puja 08-12-2026: "Failed to open the drawing"). */
async function s3Get(key: string): Promise<{ body: Uint8Array; contentType: string } | null> {
  if (!client) return null;
  let res;
  try {
    res = await client.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }));
  } catch (e) {
    const x = e as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (x?.name === 'NoSuchKey' || x?.name === 'NotFound' || x?.$metadata?.httpStatusCode === 404) return null;
    throw e;
  }
  if (!res.Body) return null;
  return { body: await res.Body.transformToByteArray(), contentType: res.ContentType || 'application/octet-stream' };
}

type StoredFile = { body: Uint8Array; contentType: string };
const STORES = ['Drive', 'Neon', 'MinIO'];

/**
 * Reads a file and says whether a store could not be read while looking: with `failed` a null means "not reachable",
 * not "missing" (Puja 23-12-2026: saved drawings showed "File missing – upload again" while the file store was down).
 * Drive first (all new files); then old copies: Neon file store (until the move job has copied it to Drive), MinIO.
 */
export async function readObject(key: string): Promise<{ file: StoredFile | null; failed: boolean }> {
  if (!driveConfigured && !useNeon && !client) throw new Error(NOT_SET);
  return firstStored<StoredFile>(
    [
      driveConfigured && (() => driveGet(key)),
      // Neon marked down: not asked (no connect wait per file), but it is a store that could not be read.
      useNeon && (() => (fileDbDown() ? Promise.reject(new Error('not reachable')) : fileDbGet(key))),
      client && (() => s3Get(key)),
    ],
    (i, e) => {
      // No line per file while Neon is marked down (fileDb logs that once). A MinIO error used to be silent.
      if (!(i === 1 && fileDbDown())) console.error(`[file store] ${STORES[i]} read failed:`, key, (e as Error)?.message);
    },
  );
}

/** Reads a file; null when no store gave it (readObject tells "missing" from "store not reachable"). */
export async function getObject(key: string): Promise<StoredFile | null> {
  return (await readObject(key)).file;
}

/** All S3 keys (for the move to Drive), page by page. */
export async function* listS3Keys(): AsyncGenerator<{ key: string; size: number }> {
  if (!client) return;
  let token: string | undefined;
  do {
    const r = await client.send(new ListObjectsV2Command({ Bucket: S3_BUCKET, ContinuationToken: token, MaxKeys: 1000 }));
    for (const o of r.Contents ?? []) if (o.Key) yield { key: o.Key, size: Number(o.Size ?? 0) };
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);
}

/** S3 read for the move job (the S3 copy itself, never Drive). */
export const getS3Object = s3Get;
