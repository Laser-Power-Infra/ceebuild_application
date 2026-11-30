import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { buildSupplierComparative, type SupplierComparative } from '@/lib/planning/supplierComparative';

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Line-wise supplier comparative for one RM indent: each supplier's current quote (Costing Master,
 * RM_RATE rows of rate type QUOTE with a supplier) in Rs/kg and value on the line weight; the
 * lowest per line is marked.
 */
export async function indentSupplierComparative(indentId: number): Promise<SupplierComparative & { indentNo: string; date: string }> {
  const ind = await prisma.rmIndent.findUnique({ where: { id: indentId }, include: { lines: { orderBy: [{ sectionKey: 'asc' }, { barLengthMm: 'desc' }] } } });
  if (!ind) throw new UserError('Indent not found.');
  const date = ymd(new Date());
  const quotes = await prisma.costRate.findMany({ where: { kind: 'RM_RATE', rateType: 'QUOTE', supplier: { not: null } } });
  const result = buildSupplierComparative(
    ind.lines.map((l) => ({ id: l.id, sectionKey: l.sectionKey, sectionLabel: l.sectionLabel, barLengthMm: l.barLengthMm, lineType: l.lineType, bars: l.bars, bufferBars: l.bufferBars, wtKg: Number(l.wtKg ?? 0) })),
    quotes.map((q) => ({ id: q.id, kind: q.kind, subject: q.subject, value: Number(q.value), unit: q.unit, effectiveFrom: ymd(q.effectiveFrom), source: q.source, rateType: q.rateType, supplier: q.supplier ?? '' })),
    { date },
  );
  return { ...result, indentNo: ind.indentNo, date };
}
