import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { driveConfigured, driveIdOf, drivePut } from '@/lib/driveStore';
import { getS3Object, listS3Keys, useDrive } from '@/lib/s3';

/**
 * Move the old uploads from S3 to Google Drive (Puja 06-12-2026, "Drive only, no S3"). Scheduler job `drive-move`:
 * every S3 file not on Drive yet is copied under the same key (same sub-folder / name rules as new uploads),
 * `limit` files per run; progress in `drive_moves` (one row per key). S3 is never deleted by the app – once the job
 * reports 0 left, S3_* can be removed from the server environment and the app runs on Drive alone.
 */
export async function runDriveMove(limit = 300): Promise<{ moved: number; already: number; failed: string[]; left: number; note?: string }> {
  if (!driveConfigured) return { moved: 0, already: 0, failed: [], left: 0, note: 'Google Drive is not configured (GOOGLE_DRIVE_SA_KEY / DRIVE_ROOT_FOLDER_ID).' };
  if (!useDrive) return { moved: 0, already: 0, failed: [], left: 0, note: 'FILE_STORE is not "drive" – new uploads still go to S3; set FILE_STORE=drive first.' };
  const done = new Set(
    (await prisma.$queryRaw<{ key: string }[]>(Prisma.sql`SELECT key FROM drive_moves`).catch(() => [] as { key: string }[])).map((r) => r.key),
  );
  const tableOk = await prisma.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT to_regclass('public.drive_moves') IS NOT NULL AS ok`).then((r) => r[0]?.ok === true).catch(() => false);
  let moved = 0;
  let already = 0;
  let left = 0;
  const failed: string[] = [];
  for await (const o of listS3Keys()) {
    if (done.has(o.key)) continue;
    if (moved + failed.length >= limit) {
      left++;
      continue;
    }
    try {
      let id = await driveIdOf(o.key);
      if (id) already++;
      else {
        const f = await getS3Object(o.key);
        if (!f) throw new Error('empty in S3');
        id = await drivePut(o.key, Buffer.from(f.body), f.contentType);
        moved++;
      }
      if (tableOk) await prisma.$executeRaw(Prisma.sql`INSERT INTO drive_moves (key, drive_id, size_bytes) VALUES (${o.key}, ${id}, ${o.size}) ON CONFLICT (key) DO NOTHING`);
    } catch (e) {
      failed.push(`${o.key}: ${(e as Error).message}`.slice(0, 300));
    }
  }
  return { moved, already, failed: failed.slice(0, 20), left };
}
