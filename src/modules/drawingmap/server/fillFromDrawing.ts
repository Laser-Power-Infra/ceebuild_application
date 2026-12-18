// Rule 267 (Puja 18-12-2026): cut length / holes / bends / welds of a mark taken from its approved drawing by the app
// itself before the automatic part drawings say "cannot generate". Rules and notes: src/lib/drawingmap/fillFromDrawing.ts.
// Never throws: a failure is returned as a note and the run goes on as before.
import 'server-only';
import { prisma } from '@/lib/prisma';
import { cutLengthFills, fillNeeds, readDueToday } from '@/lib/drawingmap/fillFromDrawing';

export const FILL_BY = 'system:auto-part-drawings';
export const FILL_LOG_FIELD = 'FILL_FROM_APPROVED_DRAWING (rule 267)';
export const READ_LOG_FIELD = 'DRAWING_READ_AUTO (rule 267)';

export interface FillResult {
  /** Something written (BOM cut length or drawing features) – the part drawings are tried again. */
  changed: boolean;
  notes: string[];
}

/** Fill what the "cannot generate" reasons of this order call for. */
export async function fillFromDrawing(orderId: number, reasons: string[], opts: { now?: Date } = {}): Promise<FillResult> {
  const need = fillNeeds(reasons);
  const out: FillResult = { changed: false, notes: [] };
  if (!need.cutLength && !need.details) return out;
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  if (!o) return out;

  // ---- cut length from the approved drawing line of the same mark
  if (need.cutLength) {
    try {
      const { loadMapping } = await import('./load');
      const m = await loadMapping(orderId, { sync: false });
      if (m.bomUploadId) {
        const up = await prisma.bomUpload.findUnique({ where: { id: m.bomUploadId }, select: { id: true, status: true } });
        const { fills, notFound } = cutLengthFills(
          m.rows.map((r) => ({
            pieceId: r.pieceId,
            markNo: r.markNo,
            sectionKey: r.sectionKey,
            lengthMm: r.lengthMm,
            approved: r.approved ? { drawingNo: r.approved.drawingNo, revision: r.approved.revision, sectionKey: r.approved.sectionKey, lengthMm: r.approved.lengthMm } : null,
          })),
        );
        if (fills.length && up?.status === 'CORRECT') {
          // ✓ Correct BOM: never changed here – the BOM owner / Admin applies it through Fix line.
          out.notes.push(`approved drawing gives the cut length of ${fills.map((f) => `${f.markNo} ${f.lengthMm} mm`).join(', ')} – apply through Fix line (BOM is ✓ Correct)`);
        } else if (fills.length) {
          await prisma.$transaction(async (tx) => {
            for (const f of fills) {
              const n = await tx.bomPiece.updateMany({ where: { id: f.pieceId, uploadId: m.bomUploadId!, OR: [{ lengthMm: null }, { lengthMm: { lte: 0 } }] }, data: { lengthMm: f.lengthMm } });
              if (!n.count) continue;
              await tx.editLog.create({
                data: { tableName: 'bom_pieces', recordId: f.pieceId, fieldName: FILL_LOG_FIELD, oldValue: 'length_mm: none', newValue: `length_mm: ${f.lengthMm} (mark ${f.markNo}, from ${f.source} – to confirm at BOM validation)`, userId: null, userName: FILL_BY },
              });
              out.changed = true;
            }
          });
          out.notes.push(`cut length taken from the approved drawing for ${fills.map((f) => `${f.markNo} ${f.lengthMm} mm`).join(', ')} – to confirm at BOM validation`);
        }
        if (notFound.length) out.notes.push(`cut length not on the approved drawing either: ${notFound.slice(0, 20).join(', ')}${notFound.length > 20 ? ` (+${notFound.length - 20})` : ''} – drawing to be asked from the client`);
      }
    } catch (e) {
      out.notes.push(`cut length from the approved drawing failed: ${(e as Error).message}`);
    }
  }

  // ---- holes / bends / welds: read the approved sheets and uploaded part drawings (cached per file hash), once a day
  if (need.details) {
    try {
      const last = await prisma.editLog.findFirst({ where: { tableName: 'orders', recordId: orderId, fieldName: READ_LOG_FIELD }, orderBy: { id: 'desc' }, select: { createdAt: true } });
      if (!readDueToday(last?.createdAt ?? null, opts.now)) {
        out.notes.push('drawing details: approved sheets already read today');
      } else {
        const user = { id: 0, name: `${FILL_BY} (rule 267)` };
        const { runPdFeatures1312 } = await import('@/modules/maintenance/server/jobPdFeatures1312');
        const pd = await runPdFeatures1312({ apply: true, user, files: {}, input: { po: o.poNumber } });
        const { runHolesCapture1012 } = await import('@/modules/maintenance/server/jobHolesCapture1012');
        const hc = await runHolesCapture1012({ apply: true, user, files: {}, input: { po: o.poNumber } });
        const summary = (rep: { Summary?: unknown }) => (Array.isArray(rep.Summary) ? rep.Summary.map((x) => Object.values(x as Record<string, unknown>).join(': ')).join(' · ') : '');
        const text = `${summary(pd)} | ${summary(hc)}`.slice(0, 3500);
        await prisma.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: READ_LOG_FIELD, oldValue: reasons.filter((r) => /hole|details/i.test(r)).slice(0, 20).join('; ').slice(0, 1000), newValue: text, userId: null, userName: FILL_BY } });
        out.changed = true;
        out.notes.push('drawing details read from the approved sheets (holes / bends / welds – to confirm)');
      }
    } catch (e) {
      out.notes.push(`drawing details read failed: ${(e as Error).message}`);
    }
  }
  return out;
}
