import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { barsKg } from '@/lib/planning/dailyPlan';
import { typedCutPlan } from '@/lib/planning/typedCut';
import { getPlanSettings } from '@/modules/settings/server';

// Cutting plan of 23-12-2026 (Puja 22-12-2026: "ok final … kal ka cutting plan usi hisab se dena" / "please abhi update krdo").
// The Lanarsy cards of 17-12 had bar patterns that no longer matched their lines (lines were merged on 20-12): their
// uncut balance is planned again on the bars really received and not cut, one cut length per bar length, no wastage.
//  - Angle 50x50x6: 4720 / 4710 = 2 x 2344, 4620 / 4615 = 2 x 2296, 4500 = 2 x 2234, 5240 = 3 x 1737 (all four lengths complete);
//    1940 mm waits for new 6000 bars (3 x 1940).
//  - ISMC 75x40: 5940 = 4 x 1476 on 263 bars (424 received less all bars cut so far). 5910 / 5780 wait for a trial bar.
//  - Flats: only marks whose first-off sample is verified (the app's own gate); the others are listed, not planned.
// Cards with production entries keep them; only their uncut balance moves.

type Want = { sectionKey: string; bar: number; cuts: string; marks: [orderId: number, mark: string, pcs: number, len?: number][]; must: boolean };
const L = (m: string) => `EPC-PD-2023-HT-${m}`;
const RETIRE = ['PC-261209-009', 'PC-261217-010', 'PC-261217-011', 'PC-261217-012', 'PC-261217-014', 'PC-261217-015', 'PC-261217-001', 'PC-261217-005', 'PC-261217-007'];
const ISA = 'ISA50X50X6';
const WANT: Want[] = [
  { sectionKey: ISA, bar: 4720, cuts: '2x2344', must: true, marks: [[2, L('010/R09-2344'), 84], [2, L('014/R08'), 80], [2, L('011/R08'), 12], [2, L('013/R08'), 12], [2, L('015/R08'), 18]] },
  { sectionKey: ISA, bar: 4710, cuts: '2x2344', must: true, marks: [[2, L('015/R08'), 46]] },
  { sectionKey: ISA, bar: 4620, cuts: '2x2296', must: true, marks: [[2, L('028/907'), 8], [2, L('027/907'), 32], [2, L('026/907'), 24], [2, L('025/907'), 18]] },
  { sectionKey: ISA, bar: 4615, cuts: '2x2296', must: true, marks: [[2, L('025/907'), 208]] },
  { sectionKey: ISA, bar: 4500, cuts: '2x2234', must: true, marks: [[2, L('028/908'), 88], [2, L('029/908'), 108]] },
  { sectionKey: ISA, bar: 5240, cuts: '3x1737', must: true, marks: [[2, L('025/910'), 58], [2, L('029/910'), 9]] },
  { sectionKey: 'ISMC75X40', bar: 5940, cuts: '4x1476', must: true, marks: [[2, L('022/905-1476'), 1052]] },
  { sectionKey: 'FLAT50X8', bar: 5560, cuts: '11x502', must: false, marks: [[2, L('022/922'), 1969]] },
  { sectionKey: 'FLAT50X8', bar: 5720, cuts: '13x437', must: false, marks: [[2, L('007/R14'), 39]] },
  { sectionKey: 'FLAT50X8', bar: 5510, cuts: '8x685', must: false, marks: [[2, L('025/914'), 225], [2, L('029/914'), 107], [2, L('028/914'), 87], [2, L('027/914'), 31], [2, L('026/914'), 23]] },
  { sectionKey: 'FLAT50X8', bar: 5370, cuts: '7x761', must: false, marks: [[2, L('025/915'), 225], [2, L('028/915'), 87], [2, L('027/915'), 31], [2, L('026/915'), 23]] },
  { sectionKey: 'FLAT50X6', bar: 6000, cuts: '113x50', must: false, marks: [[2, L('022/905-50'), 7567]] },
  { sectionKey: 'FLAT30X3', bar: 5000, cuts: '7x754', must: false, marks: [[2, L('022A/911'), 97]] },
  { sectionKey: 'FLAT50X6', bar: 6000, cuts: '1x3000+1x1940+5x130+3x100+1x20', must: false, marks: [[26, '1-FCH-1', 27], [26, '1-FCH-2', 27], [26, '1-FH-1', 135], [26, '1-FLP-2', 81], [26, '1-FLP-1', 27]] },
];
const lens = (t: string) => t.split('+').flatMap((p) => { const [q, l] = p.split('x').map(Number); return Array.from({ length: q }, () => l); }).sort((a, b) => b - a);
const CUT = ['CROPPING', 'SHEARING'];
const up = (s: string) => s.trim().toUpperCase();

export async function cuttingPlan2312(by: AuthUser): Promise<string[]> {
  const { cardContext, writeCard, openDemand, lockPlans, attachPartDrawings } = await import('@/modules/production/server/dailyPlan');
  const { orderPriorities } = await import('@/modules/production/server/priority');
  const { markGates } = await import('@/modules/drawingValidation/server/service');
  const { validateCheckedCards } = await import('./satyaData1812');
  const s = await getPlanSettings();
  const prio = await orderPriorities((await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true } })).map((o) => o.id));
  const date = new Date('2026-12-23T00:00:00Z');
  const now = new Date();
  const res = await prisma.$transaction(
    async (tx) => {
      await lockPlans(tx);
      const out: string[] = [];
      const log = (tableName: string, recordId: number, fieldName: string, oldValue: string | null, newValue: string) => tx.editLog.create({ data: { tableName, recordId, fieldName, oldValue, newValue, ...auditUser(by) } });
      // 1. Uncut balance of the old cards goes back to the open need; what was cut stays on its card for the next stages.
      for (const cardNo of RETIRE) {
        const c = await tx.planCard.findUnique({ where: { cardNo }, include: { lines: true, ops: true, planLine: true } });
        if (!c) throw new Error(`card ${cardNo} not found`);
        if (![ISA, 'ISMC75X40'].includes(c.sectionKey)) throw new Error(`${cardNo} is ${c.sectionKey}, not the section expected`);
        const made = new Map((await tx.cardEntry.groupBy({ by: ['cardLineId'], where: { cardLineId: { in: c.lines.map((l) => l.id) }, operation: { in: CUT } }, _sum: { qtyMade: true } })).map((r) => [r.cardLineId!, r._sum.qtyMade ?? 0]));
        const ch: string[] = [];
        let open = 0;
        for (const l of c.lines) {
          if (l.status !== 'OPEN') continue;
          const m = made.get(l.id) ?? 0;
          if (m >= l.plannedPcs) { open++; continue; }
          await tx.planCardLine.update({ where: { id: l.id }, data: m > 0 ? { plannedPcs: m } : { status: 'CLOSED', closedAt: now } });
          if (m > 0) open++;
          await log('production_card_line', l.id, m > 0 ? 'planned_pcs' : 'status', `OPEN, planned ${l.plannedPcs}, cut ${m}`, `${m > 0 ? `planned ${m}` : 'CLOSED'} – balance ${l.plannedPcs - m} pcs planned again on 23-12-2026 (Puja 22-12-2026)`);
          ch.push(`${l.markNo.replace('EPC-PD-2023-', '')} ${l.plannedPcs - m}`);
        }
        if (!open) {
          await tx.planCard.update({ where: { id: c.id }, data: { status: 'CLOSED', closedAt: now, validationNote: 'Closed 22-12-2026: uncut balance planned again for 23-12-2026 (Puja)' } });
          await log('production_card', c.id, 'status', c.status, 'CLOSED – planned again for 23-12-2026 (Puja 22-12-2026)');
        }
        // The bars of this line are on the new plan now (never counted twice as "on open plans").
        const cut = [...made.values()].reduce((a, n) => a + n, 0);
        if (!cut && c.planLine.qtyBars > 0) {
          await tx.dailyPlanLine.update({ where: { id: c.planLineId }, data: { qtyBars: 0, qtyKg: 0 } });
          await log('daily_plan_line', c.planLineId, 'qty_bars', String(c.planLine.qtyBars), `0 – bars on the plan of 23-12-2026`);
        }
        out.push(`${cardNo} ${c.barLengthMm} mm (cut so far ${cut}): balance moved ${ch.join(', ') || 'none'}${open ? '' : ' – closed'}`);
      }
      // 2. The new plan.
      const n = await tx.dailyPlan.count({ where: { planDate: date } });
      const plan = await tx.dailyPlan.create({ data: { planNo: `DP-261223-${n + 1}`, planDate: date, note: 'Cutting plan 23-12-2026 on uncut bars (Puja 22-12-2026)', createdBy: by.name } });
      await log('daily_plan', plan.id, 'ALL_FIELDS', 'NONE (New Record)', `${plan.planNo} – cutting plan 23-12-2026 (Puja 22-12-2026)`);
      const ctx = await cardContext(tx, plan, by, prio);
      const masters = new Map((await tx.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(WANT.map((w) => w.sectionKey))] } }, select: { sectionKey: true, label: true, kgPerM: true } })).map((m) => [m.sectionKey, m]));
      let lineNo = 0;
      for (const w of WANT) {
        const tag = `${w.sectionKey} ${w.bar} mm ${w.cuts}`;
        const { lines: dem } = await openDemand(tx, w.sectionKey, w.bar, plan.id, prio);
        const gates = await markGates(w.marks.map(([orderId, markNo]) => ({ orderId, markNo })), tx);
        const lengths = new Set(lens(w.cuts));
        const short: string[] = [];
        const avail: typeof dem = [];
        for (const [orderId, mark, pcs] of w.marks) {
          const d = dem.find((x) => x.orderId === orderId && up(x.markNo) === up(mark) && lengths.has(x.lengthMm));
          const open = d ? d.open - (ctx.taken.get(d.key) ?? 0) : 0;
          const gate = gates.get(`${orderId}|${up(mark)}`);
          if (gate?.ok === false) short.push(`${mark}: drawing not validated (${gate.reason ?? ''})`);
          else if (!d || open < pcs) short.push(`${mark}: ${Math.max(0, open)} open of ${pcs}`);
          else avail.push({ ...d, open: pcs });
        }
        if (short.length) {
          if (w.must) throw new Error(`${tag}: ${short.join('; ')}`);
          out.push(`NOT planned ${tag}: ${short.join('; ')}`);
          continue;
        }
        const total = w.marks.reduce((a, m) => a + m[2], 0);
        const bars = Math.ceil(total / lens(w.cuts).length);
        const cut = typedCutPlan(w.bar, bars, avail, lens(w.cuts), s);
        if (cut.pieces !== total) throw new Error(`${tag}: pattern gives ${cut.pieces} of ${total} pcs`);
        const m = masters.get(w.sectionKey);
        const kpm = m?.kgPerM.toNumber() ?? null;
        const source = ['FLAT50X6', 'FLAT30X3'].includes(w.sectionKey) ? 'old stock' : 'reserved new bar';
        const pl = await tx.dailyPlanLine.create({ data: { planId: plan.id, lineNo: ++lineNo, sectionKey: w.sectionKey, sectionLabel: m?.label ?? w.sectionKey, barLengthMm: w.bar, qtyBars: cut.barsUsed, qtyKg: barsKg(cut.barsUsed, w.bar, kpm), kgPerM: kpm, source, remarks: `CUT ${w.cuts}` } });
        const card = await writeCard(ctx, pl, avail, dem, cut);
        out.push(`${card.cardNo} ${tag}: ${cut.barsUsed} bars, ${cut.pieces} pcs`);
      }
      if (ctx.warnings.length) out.push(`notes: ${ctx.warnings.join('; ')}`);
      return { out, cardIds: ctx.cardIds, orderIds: [...ctx.orderIds], planId: plan.id, planNo: plan.planNo };
    },
    { timeout: 180_000, maxWait: 20_000 },
  );
  res.out.push(...(await attachPartDrawings(res.cardIds, res.orderIds, by, false).catch((e: Error) => [`part drawings: ${e.message.slice(0, 200)}`])));
  res.out.push(...(await validateCheckedCards(by, res.planId).catch((e: Error) => [`card check: ${e.message.slice(0, 200)}`])));
  return [res.planNo, ...res.out];
}

const WAIT_SAMPLE = ['PC-261209-013', 'PC-261209-014', 'PC-261209-015', 'PC-261209-016'];

/**
 * Puja 22-12-2026 ("ok"): the four Lanarsy flat cards of 09-12 (made before the first-off sample gate) leave the cutting
 * plan until the samples are verified. Uncut lines are closed with their planned pcs kept (reopen = status OPEN again);
 * the bars stay counted on their plan line, so no other plan takes them. A card whose marks are all verified is left alone.
 */
export async function flatCardsWaitSample(by: AuthUser): Promise<string[]> {
  const { firstOffFor } = await import('@/modules/drawingmap/server/approvedRefs');
  const why = 'waits for the verified first-off sample length (Puja 22-12-2026)';
  return prisma.$transaction(async (tx) => {
    const out: string[] = [];
    const now = new Date();
    for (const cardNo of WAIT_SAMPLE) {
      const c = await tx.planCard.findUnique({ where: { cardNo }, include: { lines: { where: { status: 'OPEN' } } } });
      if (!c) throw new Error(`card ${cardNo} not found`);
      if (c.status === 'CLOSED' || !c.lines.length) { out.push(`${cardNo}: already closed`); continue; }
      const fo = await firstOffFor(c.lines.map((l) => ({ orderId: l.orderId, markNo: l.markNo, sectionKey: c.sectionKey, description: l.member })), tx);
      const waits = c.lines.filter((l) => { const f = fo.get(`${l.orderId}|${up(l.markNo)}`); return !!f?.needsForming && !f.verifiedBlankMm; });
      if (!waits.length) { out.push(`${cardNo}: every sample is verified – left on the plan`); continue; }
      const made = new Map((await tx.cardEntry.groupBy({ by: ['cardLineId'], where: { cardLineId: { in: waits.map((l) => l.id) }, operation: { in: CUT } }, _sum: { qtyMade: true } })).map((r) => [r.cardLineId!, r._sum.qtyMade ?? 0]));
      for (const l of waits) {
        const m = made.get(l.id) ?? 0;
        if (m >= l.plannedPcs) continue;
        await tx.planCardLine.update({ where: { id: l.id }, data: m > 0 ? { plannedPcs: m } : { status: 'CLOSED', closedAt: now } });
        await tx.editLog.create({ data: { tableName: 'production_card_line', recordId: l.id, fieldName: m > 0 ? 'planned_pcs' : 'status', oldValue: `OPEN, planned ${l.plannedPcs}, cut ${m}`, newValue: `${m > 0 ? `planned ${m}` : 'CLOSED'} – ${l.plannedPcs - m} pcs, ${why}`, ...auditUser(by) } });
      }
      const open = await tx.planCardLine.count({ where: { cardId: c.id, status: 'OPEN' } });
      if (!open) {
        await tx.planCard.update({ where: { id: c.id }, data: { status: 'CLOSED', closedAt: now, validationNote: `Off the cutting plan: ${why}` } });
        await tx.editLog.create({ data: { tableName: 'production_card', recordId: c.id, fieldName: 'status', oldValue: c.status, newValue: `CLOSED – ${why}`, ...auditUser(by) } });
      }
      out.push(`${cardNo} ${c.sectionKey} ${c.barLengthMm} mm: ${waits.length} line(s) off the plan${open ? `, ${open} left open` : ', card closed'}`);
    }
    return out;
  }, { timeout: 60_000, maxWait: 10_000 });
}
