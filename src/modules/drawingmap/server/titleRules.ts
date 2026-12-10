import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { cmpRev, drawingKey, parseDrawingFileName } from '@/lib/drawingmap/mapping';
import { DWG_CHECK_LIST, isFileNameFallback, knownNosFor, linkProblem } from '@/lib/drawingmap/titleLink';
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
  const lib = new Map<string, { drawingNo: string; revision: string | null }>();
  for (const d of (await prisma.approvedDrawing.findMany({ where: { status: 'APPROVED' }, select: { drawingNo: true, revision: true } }).catch(() => [])).sort((a, b) => cmpRev(a.revision, b.revision))) if (!lib.has(drawingKey(d.drawingNo))) lib.set(drawingKey(d.drawingNo), d);
  for (const r of await fallbackOrderDocFiles(orderId, nos)) {
    const p = parseDrawingFileName(r.fileName, nos);
    if (!p.drawingNo) continue;
    // Validate before linking (Puja 08-12-2026): a revision in the file name that differs from the library row = Needs check.
    const why = linkProblem({ drawingNo: p.drawingNo, revision: p.revision ?? null }, lib.get(drawingKey(p.drawingNo)) ?? null);
    if (why) {
      await recordDwgCheck({ fileId: r.id, fileName: r.fileName, orderId, drawingNo: p.drawingNo, revision: p.revision ?? null, why }, user).catch(() => null);
      continue;
    }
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

/**
 * "Needs check" (Puja 08-12-2026): a file whose drawing no. matches a library row but whose revision does not – not
 * linked; one open record per file + drawing (fix_records list dwgcheck, NOTED), listed on the Approved Drawing Library.
 */
export async function recordDwgCheck(x: { fileId: number; fileName: string; orderId: number | null; drawingNo: string; revision: string | null; pages?: number[]; why: string }, user: AuthUser | null) {
  const rowKey = `${x.fileId}:${drawingKey(x.drawingNo)}`;
  const seen = await prisma.fixRecord.findFirst({ where: { listKey: DWG_CHECK_LIST, rowKey }, select: { id: true } }).catch(() => null);
  if (seen) return;
  const { saveFix } = await import('@/modules/fix/server/records');
  const sys = user ?? { id: 0, username: 'scheduler', name: 'system:approved-drawing-link', role: 'User' as AuthUser['role'] };
  await saveFix(
    { listKey: DWG_CHECK_LIST, rowKey, action: 'CONFIRM', ruleOk: false, noted: true, targetRef: JSON.stringify({ fileId: x.fileId, orderId: x.orderId, drawingNo: x.drawingNo, revision: x.revision, pages: x.pages ?? [] }), targetLabel: `${x.drawingNo} ← ${x.fileName}`.slice(0, 300), ruleNote: x.why, owner: 'Production' },
    sys,
  );
}
