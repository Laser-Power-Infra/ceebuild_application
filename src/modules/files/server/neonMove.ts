import 'server-only';
import { prisma } from '@/lib/prisma';
import { driveConfigured, drivePut } from '@/lib/driveStore';
import { fileDbConfigured, fileDbDown, fileDbGet, fileDbKeys } from '@/lib/fileDb';
import { getS3Object, listS3Keys } from '@/lib/s3';
import { qapPdfKey } from '@/modules/qap/server/service';

/**
 * Old uploads → Google Drive (Puja 23-12-2026: "all docs in Drive, the Drive link in Neon, no file bytes in Neon").
 * Scheduler job `neon-move` (key kept; it copied MinIO → Neon before): every file of the Neon file store and of MinIO
 * that has no Drive link yet (file_links) is copied to Drive under the same key, `limit` files per run; drivePut saves
 * its link in file_links. Nothing is deleted anywhere – once a run reports left 0 and nothing failed, FILE_DB_URL and
 * S3_* can be taken out of the server environment.
 */
// 25 files a run (every 10 min): the factory internet line stays free for the app (23-12-2026, app slow while copying).
export async function runNeonMove(limit = 25): Promise<{ moved: number; already: number; failed: string[]; left: number; neonFiles: number; minioFiles: number; note?: string }> {
  const out = { moved: 0, already: 0, failed: [] as string[], left: 0, neonFiles: 0, minioFiles: 0 };
  if (!driveConfigured) return { ...out, note: 'Google Drive is not set up on the server (GOOGLE_DRIVE_SA_KEY / DRIVE_ROOT_FOLDER_ID).' };
  const linked = new Set((await prisma.$queryRaw<{ key: string }[]>`SELECT key FROM file_links`).map((r) => r.key));
  const copy = async (key: string, read: () => Promise<{ body: Uint8Array; contentType: string } | null>) => {
    if (linked.has(key)) return void out.already++;
    if (out.moved + out.failed.length >= limit) return void out.left++;
    try {
      const f = await read();
      if (!f) throw new Error('empty / missing');
      await drivePut(key, Buffer.from(f.body), f.contentType);
      linked.add(key);
      out.moved++;
    } catch (e) {
      out.failed.push(`${key}: ${(e as Error).message}`.slice(0, 300));
    }
  };
  const notes: string[] = [];
  if (fileDbConfigured) {
    const keys = fileDbDown() ? null : await fileDbKeys().catch(() => null);
    if (!keys) notes.push('Neon file store not reachable – its files are copied on a later run.');
    for (const k of keys ?? []) {
      out.neonFiles++;
      await copy(k, () => fileDbGet(k));
    }
  }
  try {
    for await (const o of listS3Keys()) {
      out.minioFiles++;
      await copy(o.key, () => getS3Object(o.key));
    }
  } catch (e) {
    notes.push(`MinIO not reachable: ${(e as Error).message}`.slice(0, 200));
  }
  // File bytes still inside the app database (QAP PDFs, maintenance files / reports): copied to Drive first, the row's
  // bytes emptied only after Drive has the file (the readers fetch it from Drive by the same key).
  const inDb = async (rows: { key: string; bytes: Buffer; type: string; clear: () => Promise<unknown> }[]) => {
    for (const r of rows) {
      if (out.moved + out.failed.length >= limit) return void out.left++;
      try {
        await drivePut(r.key, r.bytes, r.type);
        await r.clear();
        out.moved++;
      } catch (e) {
        out.failed.push(`${r.key}: ${(e as Error).message}`.slice(0, 300));
      }
    }
  };
  const qaps = await prisma.$queryRaw<{ id: number; rev: number; qap_no: string; pdf: Buffer }[]>`SELECT r.id, r.rev, q.qap_no, r.pdf FROM order_qap_revisions r JOIN order_qaps q ON q.id = r.qap_id WHERE octet_length(r.pdf) > 0 LIMIT ${limit}`.catch(() => []);
  await inDb(qaps.map((r) => ({ key: qapPdfKey(r.qap_no, r.rev), bytes: r.pdf, type: 'application/pdf', clear: () => prisma.$executeRaw`UPDATE order_qap_revisions SET pdf = ''::bytea WHERE id = ${r.id}` })));
  const mf = await prisma.$queryRaw<{ name: string; bytes: Buffer }[]>`SELECT name, bytes FROM app_maintenance_files WHERE octet_length(bytes) > 0 LIMIT ${limit}`.catch(() => []);
  await inDb(mf.map((r) => ({ key: `maintenance/files/${r.name}`, bytes: r.bytes, type: 'application/octet-stream', clear: () => prisma.$executeRaw`UPDATE app_maintenance_files SET bytes = ''::bytea WHERE name = ${r.name}` })));
  const rf = await prisma.$queryRaw<{ run_id: number; name: string; bytes: Buffer }[]>`SELECT run_id, name, bytes FROM app_maintenance_run_files WHERE octet_length(bytes) > 0 LIMIT ${limit}`.catch(() => []);
  await inDb(rf.map((r) => ({ key: `maintenance/runs/${r.run_id}/${r.name}`, bytes: r.bytes, type: 'application/octet-stream', clear: () => prisma.$executeRaw`UPDATE app_maintenance_run_files SET bytes = ''::bytea WHERE run_id = ${r.run_id} AND name = ${r.name}` })));
  const rr = await prisma.$queryRaw<{ id: number; report: Buffer }[]>`SELECT id, report FROM app_maintenance_runs WHERE octet_length(report) > 0 LIMIT ${limit}`.catch(() => []);
  await inDb(rr.map((r) => ({ key: `maintenance/runs/${r.id}/report.xlsx`, bytes: r.report, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', clear: () => prisma.$executeRaw`UPDATE app_maintenance_runs SET report = ''::bytea WHERE id = ${r.id}` })));
  return { ...out, failed: out.failed.slice(0, 20), ...(notes.length ? { note: notes.join(' ') } : {}) };
}
