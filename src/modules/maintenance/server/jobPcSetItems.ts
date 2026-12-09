// Per-piece sale items in the Approved Drawing Library (Puja 09-12-2026): remark on 4 rows + "PC / set item" unit.
// Nothing else changes. An existing remark is kept – the new text is added after it (never written twice).
// Dry run = what will be written; apply = remarks + sale_unit (edit_logs).
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';

const BASE = 'Separate per-piece (set / nos) sale item – approval record only; not quoted / not in any structure order BOM or indent. Never indent or cost on kg basis. (Puja, 09-12-2026)';
const L375 = 'Letter 375 PDF awaited; needed only if an enquiry/order comes.';
// [drawing no., what it is, letter, unit]
const ROWS: [string, string, string, 'SET' | 'NOS'][] = [
  ['CCPL/ES/01', '16 mm HDG stay set for LT line (2 turn buckle)', '375', 'SET'],
  ['CB/2025/COIL-ER-24', 'Earthing coil 8 SWG GI wire (115 turns)', '375', 'NOS'],
  ['CCPL/EP/01', '3 m long x 40 mm dia GI pipe earthing', '375', 'NOS'],
  ['CB/2025/GI-PIP-ER-40x3M-24', 'GI pipe earthing 40 mm x 3 m', '2333', 'NOS'],
];
const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export async function runPcSetItems(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const { saleUnitMap, updateSaleUnit } = await import('@/modules/costing/server/drawings');
  const all = await prisma.approvedDrawing.findMany({ select: { id: true, drawingNo: true, revision: true, status: true, itemType: true, remarks: true } });
  const units = await saleUnitMap();
  const out: Record<string, unknown>[] = [];
  for (const [no, what, letter, unit] of ROWS) {
    const hits = all.filter((d) => key(d.drawingNo) === key(no) && d.status !== 'SUPERSEDED');
    if (!hits.length) {
      out.push({ drawing: no, item: what, result: 'NOT FOUND in the library – nothing written' });
      continue;
    }
    const add = letter === '375' ? `${BASE} ${L375}` : BASE;
    for (const d of hits) {
      const old = d.remarks ?? '';
      const next = old.includes(BASE) ? old : [old.trim(), add].filter(Boolean).join(' · ');
      const row = { drawing: d.drawingNo, rev: d.revision, item: d.itemType, 'remark now': old || '–', 'remark after': next, 'unit now': units.get(d.id) ?? 'kg / structure', 'unit after': `PC / set item – ${unit.toLowerCase()}`, result: '' };
      if (ctx.apply && user) {
        if (next !== old) {
          await prisma.$transaction(async (tx) => {
            await tx.approvedDrawing.update({ where: { id: d.id }, data: { remarks: next.slice(0, 1000) } });
            await tx.editLog.create({ data: { tableName: 'approved_drawings', recordId: d.id, fieldName: 'remarks', oldValue: old, newValue: next.slice(0, 1000), userName: user.name } as never });
          });
        }
        if ((units.get(d.id) ?? '') !== unit) await updateSaleUnit(d.id, unit, user as never);
        row.result = 'written';
      } else row.result = next === old && units.get(d.id) === unit ? 'already as asked' : 'to write';
      out.push(row);
    }
  }
  return {
    Summary: [
      { item: ctx.apply ? 'APPLIED' : 'DRY RUN – nothing written', value: `${out.length} library row(s)` },
      { item: 'Not found', value: out.filter((r) => String(r.result).startsWith('NOT FOUND')).length },
    ],
    Rows: out,
  };
}
