import 'server-only';
import { prisma } from '@/lib/prisma';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { buildCuttingSheet, type SheetCardIn, type SheetSection } from '@/lib/planning/cuttingSheet';

const CUT_OPS = ['CROPPING', 'SHEARING'];
export const DEAD_ORDER_STATUSES = ['CANCELLED', 'SUPERSEDED', 'SHORT_CLOSED', 'CLOSED', 'SUPPLY_HISTORY'];

/** Orders that are not to be produced any more (cancel_status set to a closing value). */
export async function deadOrderIds(ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const rows = await prisma.order.findMany({ where: { id: { in: ids }, cancelStatus: { in: DEAD_ORDER_STATUSES } }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

/** The live cutting plan: every open card of a DRAFT / RELEASED plan, balance = planned − cut per line (Puja 20-12-2026). */
export async function cuttingSheet(): Promise<{ sections: SheetSection[]; cards: number; approvalPending: number }> {
  const cards = await prisma.planCard.findMany({
    where: { status: { not: 'CLOSED' }, plan: { status: { in: ['DRAFT', 'RELEASED'] } } },
    select: { id: true, cardNo: true, cardDate: true, sectionKey: true, sectionLabel: true, barLengthMm: true, barsUsed: true, cuttingPattern: true, validatedAt: true, plan: { select: { planNo: true, status: true } }, planLine: { select: { source: true } }, lines: { where: { status: 'OPEN' }, select: { id: true, orderId: true, markNo: true, cutLengthMm: true, plannedPcs: true } } },
  });
  // Lines of cancelled / superseded / short-closed / closed orders are not planned (Puja 20-12-2026).
  const dead = await deadOrderIds([...new Set(cards.flatMap((c) => c.lines.map((l) => l.orderId)))]);
  for (const c of cards) c.lines = c.lines.filter((l) => !dead.has(l.orderId));
  const lineIds = cards.flatMap((c) => c.lines.map((l) => l.id));
  const made = new Map(
    (lineIds.length ? await prisma.cardEntry.groupBy({ by: ['cardLineId'], where: { cardLineId: { in: lineIds }, operation: { in: CUT_OPS } }, _sum: { qtyMade: true } }) : []).map((r) => [r.cardLineId, r._sum.qtyMade ?? 0]),
  );
  const input: SheetCardIn[] = cards.map((c) => ({
    cardNo: c.cardNo,
    planNo: c.plan.planNo,
    planStatus: c.plan.status,
    validated: !!c.validatedAt,
    cardDate: c.cardDate.toISOString().slice(0, 10),
    sectionKey: c.sectionKey,
    sectionLabel: c.sectionLabel,
    barLengthMm: c.barLengthMm,
    barSource: c.planLine?.source ?? null,
    barsPlanned: c.barsUsed,
    pattern: (Array.isArray(c.cuttingPattern) ? (c.cuttingPattern as { bars?: number; cuts?: number[] }[]) : []).map((p) => ({ bars: Number(p.bars) || 0, cuts: (p.cuts ?? []).map(Number) })),
    lines: c.lines.map((l) => ({ lineId: l.id, order: worksOrderNo(l.orderId), markNo: l.markNo, cutLengthMm: l.cutLengthMm, planned: l.plannedPcs, cut: made.get(l.id) ?? 0 })),
  }));
  const sections = buildCuttingSheet(input);
  const shown = sections.flatMap((s) => s.bars.flatMap((b) => b.cards));
  return { sections, cards: shown.length, approvalPending: shown.filter((c) => !c.approved).length };
}
