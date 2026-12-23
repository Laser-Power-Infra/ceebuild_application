import 'server-only';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getObject } from '@/lib/s3';
import { geminiMimeOf } from '@/lib/gemini';
import { norm } from '@/lib/drawingmap/mapping';
import type { AuthUser } from '@/lib/auth/server';
import { compareMarks, decideFile, fileNeedsThird, FILE_PROMPT, FILE_SCHEMA, type FileReading, type OrderMark } from '@/lib/ai/doubleValidate';
import { doubleChecksReady, NONE, readerA, readerB, readerC, saveCheck, storedCheck, type Reading } from '@/modules/aiGuard/server/twoReaders';
import { confirmApprovedFile, toConfirmFiles, toConfirmMeta } from './approvedLink';

// Client drawing files waiting for a drawing no. (Puja 23-12-2026: "review krk dal do name se mapping krk ya ai dimag lagao
// qty, weight, drawing ya length dekh kr"): two AI readers read the file; the rules map it to the order's marks by the
// mark, else by section + length with the qty or the weight. Confirmed only when both readers give the same drawing no.,
// revision and approval, and only for the marks both found. A QAP / GTP / photo / own drawing leaves the list (file kept).

const BY = 'Auto – double check (two AI readers)';
const USER = { id: 0, username: 'system', name: BY, role: 'Admin' } as unknown as AuthUser;
const MAX_BYTES = 20 * 1024 * 1024;

export async function checkDrawingFiles(limit: number): Promise<{ checked: number; notes: string[] }> {
  const out = { checked: 0, notes: [] as string[] };
  /** Files on record whose copy is not in the file store – one line per order, after the readings. */
  const missing = new Map<string, number>();
  if (process.env.NODE_TEST_CONTEXT || !(await doubleChecksReady())) return out;
  const { openOrders } = await import('@/modules/orderExec/server/common');
  const { tolerances } = await import('@/modules/bomCheck/server/load');
  const { allRates } = await import('@/modules/costing/server/master');
  const t = await tolerances(await allRates(), new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10));
  if (t.lenTolMm === null || t.wtTolPct === null) return { ...out, notes: ['BOM_CHECK LEN_TOL_MM / WT_TOL_PCT missing in the Costing Master'] };
  const tol = { lenMm: t.lenTolMm, wtPct: t.wtTolPct };
  for (const o of await openOrders(true)) {
    if (out.checked >= limit) break;
    const waiting = await toConfirmFiles(o.id).catch(() => []);
    // The order's approved sheets are read too, to compare the BOM with them (BOM register "not checked yet").
    const sheets = await prisma.drawingFile.findMany({ where: { orderId: o.id, kind: 'APPROVED', status: 'CURRENT', id: { notIn: waiting.map((f) => f.fileId) } }, orderBy: { id: 'asc' }, select: { id: true, fileName: true } });
    const files: { fileId: number; fileName: string; why: string; hint: string | null; compareOnly: boolean }[] = [...waiting.map((f) => ({ fileId: f.fileId, fileName: f.fileName, why: f.why, hint: f.hint, compareOnly: false })), ...sheets.map((f) => ({ fileId: f.id, fileName: f.fileName, why: '', hint: null, compareOnly: true }))];
    if (!files.length) continue;
    const up = await prisma.bomUpload.findFirst({ where: { orderId: o.id }, orderBy: { id: 'desc' }, select: { id: true } });
    const pieces = up ? await prisma.bomPiece.findMany({ where: { uploadId: up.id }, orderBy: { rowNo: 'asc' }, select: { markNo: true, sectionKey: true, lengthMm: true, qtyPerSet: true, unitWtKg: true } }) : [];
    const marks: OrderMark[] = pieces.filter((p) => p.markNo?.trim()).map((p) => ({ mark: p.markNo!.trim(), sectionKey: p.sectionKey, lengthMm: p.lengthMm === null ? null : Number(p.lengthMm), qtyPerSet: p.qtyPerSet === null ? null : Number(p.qtyPerSet), unitWtKg: p.unitWtKg === null ? null : Number(p.unitWtKg) }));
    if (!marks.length) continue;
    for (const f of files) {
      if (out.checked >= limit) break;
      const row = await prisma.drawingFile.findUnique({ where: { id: f.fileId } });
      if (!row) continue;
      // A changed BOM is a new question for the same sheet.
      const hash = createHash('sha256').update(JSON.stringify(['v3', row.s3Key, marks])).digest('hex');
      if (await storedCheck('DRAWING_FILE', f.fileId, hash)) continue;
      const obj = await getObject(row.s3Key).catch(() => null);
      if (!obj) {
        const k = o.po ?? `order ${o.id}`;
        missing.set(k, (missing.get(k) ?? 0) + 1);
        continue;
      }
      const mimeType = row.mimeType && row.mimeType !== 'application/octet-stream' ? row.mimeType : (geminiMimeOf(f.fileName) ?? '');
      const data = Buffer.from(obj.body);
      if (!/^(application\/pdf|image\/(png|jpeg|webp|gif))$/.test(mimeType) || data.length > MAX_BYTES) {
        out.notes.push(`${o.po} · ${f.fileName}: not a PDF / picture the readers can open, or over 20 MB`);
        continue;
      }
      const ask = { prompt: FILE_PROMPT, schema: FILE_SCHEMA, files: [{ mimeType, data, name: f.fileName }], purpose: 'drawing_file_double_check', refTable: 'drawing_files', refId: f.fileId };
      out.checked++;
      const [a, b] = await Promise.all([readerA<FileReading>(ask), readerB<FileReading>(ask)]);
      let c: Reading<FileReading> = NONE;
      const unsettled = compareMarks(marks, [a.r, b.r, null], tol).some((m) => m.state === 'NOT_AGREED');
      if ((!f.compareOnly && fileNeedsThird(marks, a.r, b.r, tol)) || unsettled) c = await readerC<FileReading>(ask);
      const d = decideFile(marks, a.r, b.r, c.r, tol);
      const cmp = compareMarks(marks, [a.r, b.r, c.r], tol).filter((m) => m.state !== 'NOT_ON_SHEET');
      const cmpText = cmp.length ? `BOM vs sheet: ${cmp.filter((m) => m.state === 'OK').length} ok, ${cmp.filter((m) => m.state === 'DIFFERS').length} differ, ${cmp.filter((m) => m.state === 'NOT_AGREED').length} not agreed${cmp.some((m) => m.state === 'DIFFERS') ? ` (${cmp.filter((m) => m.state === 'DIFFERS').slice(0, 6).map((m) => `${m.mark}: ${m.text}`).join('; ')})` : ''}` : 'BOM vs sheet: no mark of the BOM on the sheet';
      let done: string = f.compareOnly ? 'COMPARED' : d.action;
      let summary = f.compareOnly ? cmpText : d.summary;
      try {
        if (f.compareOnly) {
          // Nothing is changed: a difference is reported, the BOM stays as it is.
        } else
        // A file named as approved is never taken off the list by AI – a person looks at it.
        if (d.action === 'NOT_DRAWING' && /approv/i.test(f.fileName)) {
          done = 'KEEP';
          summary = `${d.summary} – but the file name says approved: check by hand`;
        } else if (d.action === 'NOT_DRAWING') {
          await prisma.drawingFile.update({ where: { id: row.id }, data: { kind: 'DOCUMENT' } });
          await prisma.editLog.create({ data: { tableName: 'drawing_files', recordId: row.id, fieldName: 'kind', oldValue: row.kind, newValue: `DOCUMENT – ${d.summary}; file kept (${f.fileName})`, userName: BY } });
        } else if (d.action === 'CONFIRM') {
          // Only the marks both readers found: the file is never spread over the whole order.
          const old = toConfirmMeta(row.meta);
          const meta = { ...((row.meta ?? {}) as Record<string, unknown>), toConfirm: { ...(old ?? { why: f.why, hint: f.hint }), scope: 'MARKS', marks: d.marks } };
          await prisma.drawingFile.update({ where: { id: row.id }, data: { meta: meta as unknown as Prisma.InputJsonValue } });
          const r = await confirmApprovedFile(row.id, { drawingNo: d.drawingNo, revision: d.revision, sheet: '', reason: `Two AI readers agree on the title block, approval and marks: ${d.marks.join(', ')}`.slice(0, 480) }, USER);
          summary += ` · linked ${r.linked.length}, kept ${r.kept.length}`;
        }
      } catch (e) {
        done = 'KEEP';
        summary = `${d.summary} – not saved: ${(e as Error).message.slice(0, 200)}`;
      }
      await saveCheck({ kind: 'DRAWING_FILE', refId: row.id, hash, result: !a.r || !b.r ? 'NO_READ' : done === 'KEEP' || (f.compareOnly && cmp.some((m) => m.state !== 'OK')) ? 'FAIL' : 'PASS', summary, outcome: { orderId: o.id, action: done, compare: cmp, ...(d.action === 'CONFIRM' ? { drawingNo: d.drawingNo, revision: d.revision, marks: d.marks.map(norm) } : {}) }, a, b, c, by: BY });
      out.notes.push(`${o.po} · ${f.fileName}: ${done} – ${summary}${f.compareOnly ? '' : ` · ${cmpText}`}`);
    }
  }
  for (const [po, n] of missing) out.notes.push(`${po}: ${n} drawing file(s) could not be opened (copy not in the file store)`);
  return out;
}
