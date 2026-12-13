import 'server-only';
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { driveConfigured, driveGet, drivePut } from '@/lib/driveStore';
import { fileDbConfigured, fileDbDown, fileDbGet, fileDbPut } from '@/lib/fileDb';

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
export const s3Configured = useNeon || useDrive || s3Ready;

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
  if (useNeon) {
    try {
      await fileDbPut(key, body, contentType);
      return;
    } catch (e) {
      // Puja 09-12-2026 (uploads failing "Could not store the drawing" while Neon is unreachable): the file goes to Google
      // Drive (service account, anyone with the link), else MinIO, under the same key – reads look there too.
      // 11-12-2026 (approved drawing uploads showing an error): MinIO on the server LAN first, then Drive; one failing
      // fallback never stops the next one.
      console.error('[file store] Neon write failed, falling back:', key, (e as Error)?.message);
      if (client) {
        try {
          await client.send(new PutObjectCommand({ Bucket: S3_BUCKET, Key: key, Body: body, ContentType: contentType || 'application/octet-stream' }));
          return;
        } catch (e2) {
          console.error('[file store] MinIO write failed:', key, (e2 as Error)?.message);
        }
      }
      if (driveConfigured) {
        await drivePut(key, body, contentType);
        return;
      }
      throw e;
    }
  }
  if (useDrive) {
    await drivePut(key, body, contentType);
    return;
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

/** Reads a file; null when it is not stored. Neon (or Drive) first, then S3 for files not moved yet. */
export async function getObject(key: string): Promise<{ body: Uint8Array; contentType: string } | null> {
  if (useNeon) {
    // Neon unreachable = look in Drive / MinIO (a fallback write may have put the file there), never a hard failure.
    const f = fileDbDown() ? null : await fileDbGet(key).catch((e) => (fileDbDown() ? null : (console.error('[file store] Neon read failed:', key, (e as Error)?.message), null)));
    if (f) return f;
    // Files moved to Google Drive before Neon (Puja 06-12-2026) are still read from Drive (Minmoy 08-12-2026: docs not opening).
    if (driveConfigured) {
      const d = await driveGet(key).catch((e) => (console.error('drive read', key, e), null));
      if (d) return d;
    }
    if (client) return s3Get(key).catch(() => null);
    return null;
  }
  if (useDrive) {
    const d = await driveGet(key);
    if (d) return d;
    if (client) return s3Get(key);
    return null;
  }
  if (!client) throw new Error(NOT_SET);
  return s3Get(key);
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
