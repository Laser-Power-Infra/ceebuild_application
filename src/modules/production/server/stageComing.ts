import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { comingToStage, type ComingOut } from '@/lib/factory/stageComing';
import { sortStageRows } from '@/lib/planning/stagePriority';
import { markPriorityAt } from '@/lib/planning/markPriority';
import { partFor } from '@/lib/assembly/partNo';
import { partIndexFor } from '@/modules/assembly/server/partNos';
import { outsideInfoForLines } from '@/modules/outsideJob/server/service';
import { markPriorityMap } from './markPriority';

// "Coming to <stage>" tab of Factory › Stage entry (Puja 10-12-2026, rule 221): open card lines (draft / released plans,
// line and card not closed) whose route has one of the stage's operations while pieces are still at an earlier stage.
// Read-only. Batched: one query for the lines, one for the pieces made, then the outside job work, part nos. and mark
// priorities of all lines together – nothing per row. Pure computation in src/lib/factory/stageComing.ts.

export interface ComingRow extends ComingOut {
  cardLineId: number;
  cardNo: string;
  planNo: string;
  planStatus: string;
  orderId: number;
  poNumber: string;
  markNo: string;
  partNo: string | null;
  partCode: string | null;
  sectionLabel: string;
  cutLengthMm: number;
  /** Order priority on the card line (HIGH / NORMAL / LOW). */
  priority: string | null;
  /** Mark priority at this stage (P1 …), null = none. */
  markPriority: number | null;
  route: { op: string; label: string }[];
}

export async function comingLines(ops: readonly string[]): Promise<ComingRow[]> {
  if (!ops.length) return [];
  const ids = (
    await prisma.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT l.card_line_id AS id FROM production_card_line l
      JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id
      WHERE l.status <> 'CLOSED' AND c.status <> 'CLOSED' AND p.status IN ('DRAFT', 'RELEASED')
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(l.process_route) = 'array' THEN l.process_route ELSE '[]'::jsonb END) e WHERE e->>'op' IN (${Prisma.join([...ops])}))`)
  ).map((r) => Number(r.id));
  if (!ids.length) return [];
  const lines = await prisma.planCardLine.findMany({
    where: { id: { in: ids } },
    select: { id: true, cardNo: true, orderId: true, poNumber: true, markNo: true, bomLineId: true, partCode: true, cutLengthMm: true, plannedPcs: true, processRoute: true, outsideProcess: true, priority: true, card: { select: { sectionKey: true, sectionLabel: true, plan: { select: { planNo: true, status: true } } } } },
    orderBy: [{ cardId: 'asc' }, { id: 'asc' }],
  });
  const orderIds = [...new Set(lines.map((l) => l.orderId))];
  const [made, outside, parts, markPrio] = await Promise.all([
    prisma.cardEntry.groupBy({ by: ['cardLineId', 'operation'], where: { cardLineId: { in: ids } }, _sum: { qtyMade: true } }),
    outsideInfoForLines(lines.filter((l) => l.outsideProcess).map((l) => l.id)).catch(() => new Map<number, { cleared: number }>()),
    partIndexFor(orderIds).catch(() => null),
    markPriorityMap(orderIds).catch(() => null),
  ]);
  const madeBy = new Map<number, Record<string, number>>();
  for (const r of made) if (r.cardLineId) madeBy.set(r.cardLineId, { ...(madeBy.get(r.cardLineId) ?? {}), [r.operation]: r._sum.qtyMade ?? 0 });
  const out: ComingRow[] = [];
  for (const l of lines) {
    const route = (Array.isArray(l.processRoute) ? (l.processRoute as { op?: string; label?: string | null }[]) : []).filter((r) => !!r?.op).map((r) => ({ op: String(r.op), label: r.label ?? String(r.op) }));
    const c = comingToStage({ route, made: madeBy.get(l.id) ?? {}, planned: l.plannedPcs, stageOps: ops, outsideCleared: l.outsideProcess ? (outside.get(l.id)?.cleared ?? 0) : null });
    if (!c) continue;
    out.push({
      ...c,
      cardLineId: l.id,
      cardNo: l.cardNo,
      planNo: l.card.plan.planNo,
      planStatus: l.card.plan.status,
      orderId: l.orderId,
      poNumber: l.poNumber,
      markNo: l.markNo,
      partNo: parts ? (partFor(parts, l.orderId, l.markNo, l.bomLineId)?.partNo ?? null) : null,
      partCode: l.partCode,
      sectionLabel: l.card.sectionLabel ?? l.card.sectionKey,
      cutLengthMm: l.cutLengthMm,
      priority: l.priority,
      markPriority: markPriorityAt(markPrio, l.orderId, l.markNo, c.op),
      route,
    });
  }
  // Same priority as the stage's line items (sortStageRows: mark priority at this stage, then the card line's order
  // priority); card order among equals.
  return sortStageRows(out, { key: (r) => ({ markPriority: r.markPriority, orderPriority: r.priority }) });
}
