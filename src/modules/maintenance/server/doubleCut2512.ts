import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { fitPattern, takeExcess } from '@/lib/planning/doubleCut';
import { cutPiecesByMark, CUT_OPERATIONS } from '@/modules/production/server/cutSoFar';

// Puja 25-12-2026 ("check krk thik kro"): Lanarsy PO …/112, Angle 50x50x6. Pieces booked as cut on the 17-12 cards (24 / 25-12)
// were still "to cut" on the 23-12 cards. The balance
// of the open lines (the plan was released on 25-12 evening) comes down to BOM − cut. No production entry is touched.
const sql = Prisma.sql;
const up = (s: string) => s.trim().toUpperCase();
// Factory list "Planning no. 112" (Puja 25-12, 11:41): HT-029/910 = 69 pcs cut, HT-029/909 entered over its BOM. Their entries
// count the same pieces twice, so BOM − cut would close pieces not cut yet – left open until the entries are settled.
const ENTRIES_DOUBTFUL = ['EPC-PD-2023-HT-029/910', 'EPC-PD-2023-HT-029/909'];
const MAX_PCS = 600; // found 482 on 25-12, 11:45; clearly more = the data is not what was checked, nothing is changed

export async function doubleCut2512(by: AuthUser, orderId: number, sectionKey: string): Promise<string[]> {
  const { lockPlans } = await import('@/modules/production/server/dailyPlan');
  return prisma.$transaction(async (tx) => {
    await lockPlans(tx);
    const cards = await tx.planCard.findMany({
      where: { sectionKey, status: { not: 'CLOSED' }, plan: { status: { in: ['DRAFT', 'RELEASED'] } }, lines: { some: { orderId, status: 'OPEN' } } },
      orderBy: { id: 'desc' },
      include: { lines: { where: { status: 'OPEN' }, orderBy: { id: 'desc' } }, ops: true, planLine: true, plan: { select: { status: true } } },
    });
    const ids = cards.flatMap((c) => c.lines.map((l) => l.id));
    const made = new Map((await tx.cardEntry.groupBy({ by: ['cardLineId'], where: { cardLineId: { in: ids }, operation: { in: [...CUT_OPERATIONS] } }, _sum: { qtyMade: true } })).map((r) => [r.cardLineId!, r._sum.qtyMade ?? 0]));
    const cut = new Map((await cutPiecesByMark(tx, [orderId])).map((c) => [c.mark, c.pieces]));
    const bom = new Map(
      (await tx.$queryRaw<{ mark: string; qty: number | null }[]>(sql`SELECT upper(btrim(mark_no)) AS mark, CASE WHEN count(*) = count(total_qty) THEN sum(total_qty)::float END AS qty FROM bom_pieces
        WHERE upload_id = (SELECT max(id) FROM bom_uploads WHERE order_id = ${orderId}) AND NOT scope_removed AND mark_no IS NOT NULL GROUP BY 1`)).map((r) => [r.mark, r.qty]),
    );
    const lines = cards.flatMap((c) => c.lines.filter((l) => l.orderId === orderId && !ENTRIES_DOUBTFUL.includes(up(l.markNo))).map((l) => ({ id: l.id, mark: up(l.markNo), planned: l.plannedPcs, made: made.get(l.id) ?? 0 })));
    const plan = takeExcess(lines, cut, bom);
    const total = [...plan.values()].reduce((a, n) => a + n, 0);
    if (!total) return ['nothing planned twice – no change'];
    if (total > MAX_PCS) return [`${total} pcs found, more than checked (${MAX_PCS}) – nothing changed`];
    const out: string[] = [`${total} pcs taken off the open cards`];
    const now = new Date();
    const log = (tableName: string, recordId: number, fieldName: string, oldValue: string | null, newValue: string) => tx.editLog.create({ data: { tableName, recordId, fieldName, oldValue, newValue, ...auditUser(by) } });
    for (const c of cards.filter((x) => x.lines.some((l) => plan.has(l.id)))) {
      const next = new Map(c.lines.map((l) => [l.id, l.plannedPcs - (plan.get(l.id) ?? 0)]));
      // Bars only for what is still to cut; a line the pattern never covered goes back to the open need too.
      const need = c.lines.map((l) => ({ id: l.id, len: l.cutLengthMm, pcs: Math.max(0, next.get(l.id)! - (made.get(l.id) ?? 0)) }));
      const old = (Array.isArray(c.cuttingPattern) ? c.cuttingPattern : []) as { bars: number; cuts: number[]; scrapMm?: number; scrapPct?: number }[];
      const cutHere = c.lines.some((l) => (made.get(l.id) ?? 0) > 0);
      const fit = fitPattern(old, need);
      for (const [id, less] of fit.short) next.set(id, next.get(id)! - less);
      const txt: string[] = [];
      for (const l of c.lines) {
        const n = next.get(l.id)!;
        if (n === l.plannedPcs) continue;
        await tx.planCardLine.update({ where: { id: l.id }, data: n > 0 ? { plannedPcs: n } : { status: 'CLOSED', closedAt: now } });
        await log('production_card_line', l.id, 'planned_pcs', String(l.plannedPcs), `${n > 0 ? n : '0 – line closed'}${plan.has(l.id) ? ` – ${plan.get(l.id)} pcs already cut on another card` : ' – no bar for it on this card, back to the open need'} (double cutting, Puja 25-12-2026)`);
        txt.push(`${l.markNo.replace('EPC-PD-2023-', '')} ${l.cutLengthMm}: ${l.plannedPcs}→${Math.max(0, n)}`);
      }
      const left = c.lines.filter((l) => next.get(l.id)! > 0);
      for (const o of c.ops) {
        const on = left.filter((l) => ((l.processRoute as { op: string }[]) ?? []).some((r) => r.op === o.operation));
        const pcs = on.reduce((a, l) => a + next.get(l.id)!, 0);
        if (pcs !== o.plannedPcs) await tx.cardOperation.update({ where: { id: o.id }, data: { plannedPcs: pcs, plannedKg: on.every((l) => l.unitWtKg) ? Math.round(on.reduce((a, l) => a + l.unitWtKg!.toNumber() * next.get(l.id)!, 0) * 1000) / 1000 : o.plannedKg } });
      }
      const bars = left.length ? fit.bars : 0;
      await tx.planCard.update({
        where: { id: c.id },
        data: {
          pieces: left.reduce((a, l) => a + next.get(l.id)!, 0),
          ...(left.length ? { cuttingPattern: fit.pattern as unknown as Prisma.InputJsonValue, barsUsed: bars } : {}),
          ...(left.length ? {} : { status: 'CLOSED', closedAt: now, validationNote: 'Closed 25-12-2026: every piece already cut on the earlier cards (Puja)' }),
        },
      });
      await log('production_card', c.id, 'cutting_pattern', JSON.stringify(old).slice(0, 1500), left.length ? `${bars} bars – ${JSON.stringify(fit.pattern).slice(0, 1500)}` : 'CLOSED – every piece already cut');
      if (!cutHere && bars < c.planLine.qtyBars) {
        await tx.dailyPlanLine.update({ where: { id: c.planLineId }, data: { qtyBars: bars, ...(c.planLine.kgPerM ? { qtyKg: Math.round(bars * c.barLengthMm * c.planLine.kgPerM.toNumber()) / 1000 } : {}) } });
        await log('daily_plan_line', c.planLineId, 'qty_bars', String(c.planLine.qtyBars), `${bars} (double cutting, Puja 25-12-2026)`);
      }
      out.push(`${c.cardNo} ${c.barLengthMm} mm: ${txt.join(', ')}; ${left.length ? `${bars} bars` : 'closed'}`);
    }
    return out;
  }, { timeout: 120_000, maxWait: 20_000 });
}
