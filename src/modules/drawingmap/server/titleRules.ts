import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { drawingKey, parseDrawingFileName } from '@/lib/drawingmap/mapping';
import { isFileNameFallback, knownNosFor } from '@/lib/drawingmap/titleLink';
import { pieceDrawingNo } from './approvedRefs';

// Rule step of "approved sheets inside the PO documents" (Puja 07-12-2026, no AI): a drawing that came with the PO is
// matched by its file name against the approved drawing master AND the order's own BOM drawing nos. Rows stored earlier
// under their file name (no known no. then) are re-checked and relabelled when the name now matches (edit_logs).

const who = (user: AuthUser | null) => (user ? auditUser(user) : { userName: 'system' });

/** Drawing nos. of the order's latest BOM (Drawing column, else the mark's drawing prefix), distinct by key. */
export async function orderBomDrawingNos(orderId: number): Promise<string[]> {
  const u = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!u) return [];
  const ps = await prisma.bomPiece.findMany({ where: { uploadId: u.id }, select: { markNo: true, raw: true, lengthMm: true } });
  const out = new Map<string, string>();
  for (const p of ps) {
    if (!p.markNo?.trim()) continue;
    const n = pieceDrawingNo(p.markNo, p.raw, p.lengthMm);
    if (n && drawingKey(n) && !out.has(drawingKey(n))) out.set(drawingKey(n), n);
  }
  return [...out.values()];
}

/** Known drawing nos. for the file-name match of an order: approved drawing master + the order's BOM drawing nos. */
export async function knownDrawingNosFor(orderId: number | null): Promise<string[]> {
  const [lib, bom] = await Promise.all([prisma.approvedDrawing.findMany({ select: { drawingNo: true } }), orderId ? orderBomDrawingNos(orderId) : Promise.resolve([])]);
  return knownNosFor(lib.map((d) => d.drawingNo), bom);
}

/** PO-document drawing files of the order still stored under their file name (no master / BOM drawing no.). */
export async function fallbackOrderDocFiles(orderId: number, known: string[]) {
  const keys = new Set(known.map(drawingKey));
  const rows = await prisma.drawingFile.findMany({ where: { orderId, kind: 'APPROVED', source: 'ORDER_DOCUMENT', status: 'CURRENT' }, orderBy: { id: 'asc' } });
  return rows.filter((r) => isFileNameFallback(r, keys));
}

/** Re-check the file-name fallback rows of an order against the known drawing nos.; relabel the ones that now match. */
export async function relabelByFileName(orderId: number, user: AuthUser | null, known?: string[]): Promise<{ relabelled: { fileId: number; drawingNo: string }[] }> {
  const nos = known ?? (await knownDrawingNosFor(orderId));
  const out: { fileId: number; drawingNo: string }[] = [];
  for (const r of await fallbackOrderDocFiles(orderId, nos)) {
    const p = parseDrawingFileName(r.fileName, nos);
    if (!p.drawingNo) continue;
    const next = { drawingNo: p.drawingNo, revision: p.revision ?? r.revision, sheet: p.sheet ?? r.sheet };
    await prisma.$transaction(async (tx) => {
      await tx.drawingFile.update({ where: { id: r.id }, data: next });
      await tx.editLog.create({
        data: {
          tableName: 'drawing_files',
          recordId: r.id,
          fieldName: 'drawing_no',
          oldValue: JSON.stringify({ drawingNo: r.drawingNo, revision: r.revision, sheet: r.sheet }),
          newValue: JSON.stringify({ ...next, rule: 'File name matches a BOM / master drawing no.', fileName: r.fileName }),
          ...who(user),
        },
      });
    });
    out.push({ fileId: r.id, drawingNo: p.drawingNo });
  }
  return { relabelled: out };
}
