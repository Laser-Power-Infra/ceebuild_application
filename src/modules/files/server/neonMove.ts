import 'server-only';
import { fileDbConfigured, fileDbDown, fileDbKeys, fileDbPut, fileDbStats } from '@/lib/fileDb';
import { getS3Object, listS3Keys } from '@/lib/s3';

/**
 * Copy the old uploads from MinIO (S3) to Neon (Minmoy 08-12-2026: "no MinIO, all files on Neon"). Scheduler job
 * `neon-move`: every MinIO file not on Neon yet is copied under the same key, `limit` files per run. The app never
 * deletes from MinIO – once a run reports left 0 (and nothing failed), S3_* can be removed from the server
 * environment and the MinIO container stopped.
 */
export async function runNeonMove(limit = 300): Promise<{ moved: number; already: number; failed: string[]; left: number; minioFiles: number; neon: { files: number; mb: number }; note?: string }> {
  const empty = { moved: 0, already: 0, failed: [] as string[], left: 0, minioFiles: 0, neon: { files: 0, mb: 0 } };
  if (!fileDbConfigured) return { ...empty, note: 'FILE_DB_URL is not set on the server.' };
  if (fileDbDown()) return { ...empty, note: 'Neon not reachable from the server – skipped this run (files are read from MinIO meanwhile).' };
  const have = await fileDbKeys().catch((e) => {
    if (fileDbDown()) return null;
    throw e;
  });
  if (!have) return { ...empty, note: 'Neon not reachable from the server – skipped this run (files are read from MinIO meanwhile).' };
  let moved = 0;
  let already = 0;
  let left = 0;
  let minioFiles = 0;
  const failed: string[] = [];
  try {
    for await (const o of listS3Keys()) {
      minioFiles++;
      if (have.has(o.key)) {
        already++;
        continue;
      }
      if (moved + failed.length >= limit) {
        left++;
        continue;
      }
      try {
        const f = await getS3Object(o.key);
        if (!f) throw new Error('empty / missing in MinIO');
        await fileDbPut(o.key, Buffer.from(f.body), f.contentType);
        moved++;
      } catch (e) {
        failed.push(`${o.key}: ${(e as Error).message}`.slice(0, 300));
      }
    }
  } catch (e) {
    return { ...empty, already, moved, failed, note: `MinIO not reachable: ${(e as Error).message}`.slice(0, 300) };
  }
  const s = await fileDbStats();
  return { moved, already, failed: failed.slice(0, 20), left, minioFiles, neon: { files: s.files, mb: Math.round(s.bytes / 1048576) } };
}
