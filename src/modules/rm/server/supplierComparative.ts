import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { buildSupplierComparative, type SupplierComparative } from '@/lib/planning/supplierComparative';
import { resolveVendorByName, vendorPerformance } from '@/modules/vendor/server/master';

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Line-wise supplier comparative for one RM indent: each supplier's current quote (Costing Master,
 * RM_RATE rows of rate type QUOTE with a supplier) in Rs/kg and value on the line weight; the
 * lowest per line is marked.
 */
export async function indentSupplierComparative(indentId: number): Promise<SupplierComparative & { indentNo: string; date: string; vendorScores: Record<string, { vendorId: number; code: string | null; score: number | null; onHold: boolean }> }> {
  const ind = await prisma.rmIndent.findUnique({ where: { id: indentId }, include: { lines: { orderBy: [{ sectionKey: 'asc' }, { barLengthMm: 'desc' }] } } });
  if (!ind) throw new UserError('Indent not found.');
  const date = ymd(new Date());
  const quotes = await prisma.costRate.findMany({ where: { kind: 'RM_RATE', rateType: 'QUOTE', supplier: { not: null } } });
  const result = buildSupplierComparative(
    ind.lines.map((l) => ({ id: l.id, sectionKey: l.sectionKey, sectionLabel: l.sectionLabel, barLengthMm: l.barLengthMm, lineType: l.lineType, bars: l.bars, bufferBars: l.bufferBars, wtKg: Number(l.wtKg ?? 0) })),
    quotes.map((q) => ({ id: q.id, kind: q.kind, subject: q.subject, value: Number(q.value), unit: q.unit, effectiveFrom: ymd(q.effectiveFrom), source: q.source, rateType: q.rateType, supplier: q.supplier ?? '' })),
    { date },
  );
  // Vendor performance score next to each quoting supplier (Puja 01-12-2026, item C).
  const vendorScores: Record<string, { vendorId: number; code: string | null; score: number | null; onHold: boolean }> = {};
  const ids = new Map<string, number>();
  for (const s of result.suppliers) {
    const id = await resolveVendorByName(prisma, s.name);
    if (id) ids.set(s.key, id);
  }
  if (ids.size) {
    const [perf, vs] = await Promise.all([vendorPerformance([...ids.values()]), prisma.partyMaster.findMany({ where: { id: { in: [...ids.values()] } }, select: { id: true, vendorCode: true, vendorStatus: true } })]);
    for (const [key, id] of ids) {
      const v = vs.find((x) => x.id === id);
      vendorScores[key] = { vendorId: id, code: v?.vendorCode ?? null, score: perf.get(id)?.score ?? null, onHold: v?.vendorStatus === 'ON_HOLD' };
    }
  }
  return { ...result, indentNo: ind.indentNo, date, vendorScores };
}
