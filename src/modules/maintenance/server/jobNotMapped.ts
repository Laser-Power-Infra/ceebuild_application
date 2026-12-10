// "Not mapped" part drawings (backlog 1.6, Puja 09-12-2026): every mark the drawing validation counts as not mapped, by
// order and reason, with the fix that applies –
//   PART_DRAWING   approved sheet known, part drawing not generated       -> apply: generate the missing part drawings
//   SHEET_MISSING  approved drawing no. known, its sheet not on file       -> upload the sheet / chase the client
//   NO_DRAWING     no approved drawing no. on the BOM line                 -> tag manually (Fix line on Approve indent lines)
// Dry run = the list (nothing written); apply = only the PART_DRAWING fix (the app's own "Generate missing part
// drawings", annexure format; values not on the sheet print FOR APPROVAL, never invented).
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';
import { ownSheetText } from '@/lib/drawingValidation/sheet';

type Reason = 'PART_DRAWING' | 'SHEET_MISSING' | 'NO_DRAWING';
const FIX: Record<Reason, string> = {
  PART_DRAWING: 'Auto: generate the part drawing (apply)',
  SHEET_MISSING: 'Upload the approved sheet / chase the client (or set Approved via item)',
  NO_DRAWING: 'Tag manually: drawing no. on the BOM line (Fix line)',
};

export async function runNotMapped(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const admin = await prisma.user.findFirst({ where: { role: 'Admin', isActive: true }, select: { id: true, name: true, role: true } });
  const as = { id: user?.id ?? admin?.id ?? 0, name: user?.name ?? admin?.name ?? 'system', role: 'Admin' } as never;
  const { dvValidationList } = await import('@/modules/drawingValidation/server/service');
  const list = await dvValidationList(as, null);
  const rows: { order: string; orderId: number; item: string; mark: string; reason: Reason; detail: string; fix: string }[] = [];
  for (const g of list.groups)
    for (const r of g.rows) {
      if ((r as { tab?: string }).tab !== 'NOT_MAPPED') continue;
      // Structured reason (backlog 1.6, MAP_UNMAPPED_1012 has the full list and the auto-map rules).
      const reason: Reason = r.approvedDrawing ? 'PART_DRAWING' : r.notMapped?.reason === 'SHEET_NOT_ON_FILE' ? 'SHEET_MISSING' : 'NO_DRAWING';
      rows.push({ order: g.poNumber, orderId: g.orderId, item: g.itemLabel, mark: r.mark, reason, detail: r.approvedDrawing ? `Part drawing not generated (approved: ${r.approvedDrawing.label})` : r.statusText, fix: FIX[reason] });
    }
  const byOrder = new Map<string, Record<Reason, number>>();
  for (const r of rows) {
    const c = byOrder.get(r.order) ?? { PART_DRAWING: 0, SHEET_MISSING: 0, NO_DRAWING: 0 };
    c[r.reason]++;
    byOrder.set(r.order, c);
  }
  const applied: Record<string, unknown>[] = [];
  if (ctx.apply && user) {
    const { generateMissingPartDrawings } = await import('@/modules/drawingmap/server/autoDrawings');
    for (const oid of [...new Set(rows.filter((r) => r.reason === 'PART_DRAWING').map((r) => r.orderId))]) {
      try {
        const g = await generateMissingPartDrawings(oid, as);
        applied.push({ order: rows.find((r) => r.orderId === oid)?.order, result: g.note });
      } catch (e) {
        applied.push({ order: rows.find((r) => r.orderId === oid)?.order, result: `NOT generated: ${(e as Error).message}` });
      }
    }
  }
  const total = (k: Reason) => rows.filter((r) => r.reason === k).length;
  return {
    Summary: [
      { item: ctx.apply ? 'APPLIED (part drawings generated where the sheet is known)' : 'DRY RUN – nothing written', value: `${rows.length} mark(s) not mapped` },
      { item: 'Approved sheet known – part drawing to generate (auto)', value: total('PART_DRAWING') },
      { item: 'Approved drawing no. known – sheet not on file', value: total('SHEET_MISSING') },
      { item: 'No approved drawing no. on the BOM line – tag manually', value: total('NO_DRAWING') },
      { item: 'Banner now', value: `to validate ${list.summary.marks} · not mapped ${list.summary.notMapped}${list.summary.ownSheetAwaited ? ` · ${ownSheetText(list.summary)}` : ''}` },
    ],
    'By order': [...byOrder].map(([order, c]) => ({ order, 'part drawing (auto)': c.PART_DRAWING, 'sheet missing': c.SHEET_MISSING, 'tag manually': c.NO_DRAWING })),
    'Marks not mapped': rows.map(({ orderId: _o, ...r }) => r),
    ...(applied.length ? { Applied: applied } : {}),
  };
}
