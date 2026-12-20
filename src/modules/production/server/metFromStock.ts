import 'server-only';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { planBars, sortOpen, type CutPlanOut } from '@/lib/planning/dailyPlan';
import { nextWorkingDay, tagsOf } from '@/lib/planning/receiptPlan';
import { OPERATION_LABELS, isOperation } from '@/lib/planning/machines';
import { MFS_RULE, mfsBarGroups, mfsMarker, parseMfsMarker, releaseState, type BarSourceIn, type CardGateIn } from '@/lib/rm/metFromStock';
import { getPlanSettings } from '@/modules/settings/server';
import { audit, type Tx } from '@/modules/rm/server/common';
import { markGates } from '@/modules/drawingValidation/server/service';
import { cardDrawingGaps } from '@/modules/drawingmap/server/approvedRefs';
import { orderPriorities, type OrderPriority } from './priority';
import { sectionMachineMap } from './sectionMachines';
import { attachPartDrawings, barStock, lockPlans, openDemand, releasePlan, writeCard, type CardCtx, type Demand } from './dailyPlan';

// Met from stock – production planning on issue of the RM indent (rule 237, Puja 11-12-2026: "Those indents met from
// stock will be auto allocated and issued production planning for the same"). Pure rules: src/lib/rm/metFromStock.ts.
//  1. Cutting jobs: the stock-based production plan of the order (generateProductionPlan INCREMENTAL – store bars reserved
//     to the order / its issued indent and received bars given to it are reserved to its BOM pieces; kept jobs stay).
//  2. Production cards: the bars allocated to the order (store rows reserved IND-<order>-…, received bars given to it by
//     the lot allocation) less the bars already on its open met-from-stock plans, capped at what the plant still has free
//     (barStock), are cut for the order's open BOM pieces (openDemand: validated BOM, net of cut pieces and open cards,
//     first-off rule of forming items; marks held for drawing validation stay off) – cut lengths from the BOM, order +
//     mark tag per cut (planBars). One draft plan per order and plan date (next working day, note [MFS o=<order>]),
//     order-wise cards (writeCard: route, drawing, machines, priority). Cut pieces / finished parts allocated need no
//     cutting: they are booked as cut ("From stock" entries) and go to the next stage.
//  3. Release through the normal path (releasePlan, no override) only when every card passes every gate: Satya's
//     validation, a machine per operation, approved drawing (or the Admin's card override), drawing validation. A gated
//     card stays Draft with the reason; Satya's validation of the last card releases it (validateCardAction).
// Idempotent: a re-run only adds what is missing (open demand and bars already planned are netted) and re-tries release.

const sql = Prisma.sql;
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const day = (d: Date) => d.toISOString().slice(0, 10);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const up = (s: string) => s.trim().toUpperCase();
const opLabel = (op: string) => (isOperation(op) ? OPERATION_LABELS[op] : op);

/** The rule's actor for the release (recorded as "Auto (rule)", Admin role; no override is ever passed). */
async function ruleActor(): Promise<AuthUser> {
  const { AUTO_RULE_USER } = await import('@/modules/satya/server/stockAssignAuto');
  return AUTO_RULE_USER;
}

export interface MfsCardRow {
  plan: string;
  card: string;
  section: string;
  barLengthMm: number;
  bars: number;
  pcs: number;
  /** Released / Draft – held / Would make (dry run) */
  status: string;
  reasons: string;
}

export interface MfsPlanReport {
  orderId: number;
  poNumber: string;
  /** Cutting jobs result (stock-based plan) or why not. */
  jobs: string | null;
  /** Allocated bars per section + length (given / to plan now). */
  bars: { section: string; lengthMm: number; given: number; toPlan: number; sources: string; note: string | null }[];
  /** Cards made in this run (or that would be made – dry run). */
  newCards: MfsCardRow[];
  /** Every open met-from-stock card of the order with its state after the release attempt. */
  cards: MfsCardRow[];
  /** Marks left off the cards: drawing not validated. */
  heldMarks: string[];
  /** Cut pieces / finished parts from stock (booked as cut – no cutting). */
  cutPieces: number;
  provisional: boolean;
  notes: string[];
}

/** Store rows reserved to the order (assigned bars / approved allocations / its issued indent) + received bars given to it. */
async function allocatedBars(orderId: number): Promise<BarSourceIn[]> {
  const { heldStockIds } = await import('@/modules/satya/server/assign');
  const held = await heldStockIds();
  const rows = await prisma.rmStoreStock.findMany({
    where: { active: true, qty: { gt: 0 }, notToCut: null, reservedIndentNo: { startsWith: `IND-${orderId}-` }, ...(held.length ? { id: { notIn: held } } : {}) },
    select: { id: true, section: true, sectionKey: true, lengthMm: true, qty: true, kind: true, reservedIndentNo: true },
    orderBy: { id: 'asc' },
  });
  const out: BarSourceIn[] = rows.map((r) => ({ sectionKey: r.sectionKey, lengthMm: r.lengthMm, bars: r.qty, source: `Store row #${r.id} ${r.section} ${r.lengthMm} mm × ${r.qty}${r.kind === 'OFFCUT' ? ' (offcut)' : ''} (${r.reservedIndentNo})` }));
  const { receivedBarsForOrder } = await import('@/modules/rm/server/receivedBars');
  for (const b of await receivedBarsForOrder(prisma, orderId).catch(() => [])) if (b.bars > 0) out.push({ sectionKey: b.sectionKey, lengthMm: b.lengthMm, bars: b.bars, source: `${b.source} × ${b.bars}` });
  return out;
}

/** Open (draft / released) met-from-stock plans of the order with their lines. */
async function openMfsPlans(orderId: number) {
  return prisma.dailyPlan.findMany({ where: { status: { in: ['DRAFT', 'RELEASED'] }, note: { contains: mfsMarker(orderId) } }, include: { lines: true }, orderBy: { id: 'asc' } });
}

/** Card writer that appends to a plan (never removes its cards – a re-run only adds what is missing). */
async function appendContext(tx: Tx, plan: { id: number; planNo: string; planDate: Date }, user: AuthUser, prio: Map<number, OrderPriority>): Promise<CardCtx> {
  const overrides = new Map((await tx.markRouteOverride.findMany()).map((r) => [`${r.orderId}|${up(r.markNo)}`, r.route]));
  const machines = await tx.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, operation: true } });
  const date = day(plan.planDate);
  const prefix = `PC-${date.slice(2, 4)}${date.slice(5, 7)}${date.slice(8, 10)}-`;
  const n = await tx.planCard.count({ where: { cardNo: { startsWith: prefix } } });
  const sectionMachines = await sectionMachineMap(tx);
  return { tx, plan, user, prio, overrides, machines, sectionMachines, date, n, machineLoad: new Map(), infoCache: new Map(), regRoutes: new Map(), outsideCache: new Map(), taken: new Map(), warnings: [], cardIds: [], orderIds: new Set() };
}

interface Planned {
  sectionKey: string;
  sectionLabel: string;
  kgPerM: number | null;
  lengthMm: number;
  sources: string[];
  cut: CutPlanOut;
  lines: Demand[];
}

/** Gate state of the cards of the order's DRAFT met-from-stock plans (+ released / held rows of its open plans). */
async function gateRows(orderId: number): Promise<{ planId: number; planNo: string; status: string; gates: CardGateIn[]; rows: MfsCardRow[] }[]> {
  const plans = await prisma.dailyPlan.findMany({
    where: { status: { in: ['DRAFT', 'RELEASED'] }, note: { contains: mfsMarker(orderId) } },
    include: { cards: { include: { ops: true, lines: { select: { orderId: true, markNo: true, plannedPcs: true } } } } },
    orderBy: { id: 'asc' },
  });
  const out: { planId: number; planNo: string; status: string; gates: CardGateIn[]; rows: MfsCardRow[] }[] = [];
  for (const p of plans) {
    const drafts = p.status === 'DRAFT' ? p.cards : [];
    const gaps = drafts.length ? await cardDrawingGaps(drafts.map((c) => c.id)) : new Map<number, string[]>();
    const dg = drafts.length ? await markGates(drafts.flatMap((c) => c.lines.map((l) => ({ orderId: l.orderId, markNo: l.markNo })))) : new Map();
    const gates: CardGateIn[] = drafts.map((c) => ({
      cardNo: c.cardNo,
      validated: !!c.validatedAt,
      noMachine: c.ops.filter((o) => !o.machineId).map((o) => opLabel(o.operation)),
      drawingGaps: gaps.get(c.id) ?? [],
      drawingOverride: !!c.drawingOverrideAt,
      markHolds: [...new Set(c.lines.filter((l) => dg.get(`${l.orderId}|${up(l.markNo)}`)?.ok === false).map((l) => `${l.markNo}: ${dg.get(`${l.orderId}|${up(l.markNo)}`)?.reason ?? 'not validated'}`))],
    }));
    const rows = p.cards.map((c) => ({ plan: p.planNo, card: c.cardNo, section: c.sectionLabel ?? c.sectionKey, barLengthMm: c.barLengthMm, bars: c.barsUsed, pcs: c.lines.reduce((a, l) => a + l.plannedPcs, 0), status: p.status === 'RELEASED' ? 'Released' : 'Draft', reasons: '' }));
    out.push({ planId: p.id, planNo: p.planNo, status: p.status, gates, rows });
  }
  return out;
}

/**
 * Release attempt of the order's DRAFT met-from-stock plans: released through releasePlan (no override) only when no
 * card has a gate; otherwise the card stays Draft with the reasons. dry = gates only.
 */
export async function releaseMfsPlans(orderId: number, opts: { dry?: boolean; planId?: number } = {}): Promise<MfsCardRow[]> {
  const out: MfsCardRow[] = [];
  for (const p of await gateRows(orderId)) {
    if (opts.planId && p.planId !== opts.planId) continue;
    if (p.status !== 'DRAFT') {
      out.push(...p.rows);
      continue;
    }
    const st = releaseState(p.gates);
    const why = new Map(st.held.map((h) => [h.cardNo, h.reasons.join('; ')]));
    let released = false;
    let fail: string | null = null;
    if (st.release && !opts.dry) {
      try {
        await releasePlan(p.planId, await ruleActor(), null);
        released = true;
      } catch (e) {
        fail = (e as Error).message.slice(0, 300);
      }
    }
    for (const r of p.rows) {
      const reasons = why.get(r.card) ?? fail ?? '';
      out.push({ ...r, status: released ? 'Released' : st.release && opts.dry ? 'Draft – would be released' : 'Draft – held', reasons: reasons || (st.release ? '' : 'another card of this plan is held') });
    }
  }
  return out;
}

/** Satya validated a card: when it is on a met-from-stock draft plan and every gate now passes, the plan is released. */
export async function releaseAfterValidation(cardId: number): Promise<string | null> {
  const c = await prisma.planCard.findUnique({ where: { id: cardId }, select: { planId: true, plan: { select: { note: true, status: true, planNo: true } } } });
  const orderId = parseMfsMarker(c?.plan.note);
  if (!c || !orderId || c.plan.status !== 'DRAFT') return null;
  const rows = await releaseMfsPlans(orderId, { planId: c.planId });
  if (rows.length && rows.every((r) => r.status === 'Released')) return `${c.plan.planNo} released (met from stock, all cards validated – ${MFS_RULE}).`;
  return null;
}

/**
 * Production planning of the pieces met from stock for one order (cutting jobs + cards + release attempt).
 * dry = what would be made (nothing saved, gates only). Never throws for a planning gap – the reasons are in the report.
 */
export async function planMetFromStock(orderId: number, user: AuthUser, opts: { dry?: boolean; cap?: (d: Demand) => number; capNote?: string } = {}): Promise<MfsPlanReport> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, cancelStatus: true } });
  const rep: MfsPlanReport = { orderId, poNumber: order?.poNumber ?? `#${orderId}`, jobs: null, bars: [], newCards: [], cards: [], heldMarks: [], cutPieces: 0, provisional: false, notes: [] };
  if (!order) {
    rep.notes.push('Order not found');
    return rep;
  }
  if (order.cancelStatus) {
    rep.notes.push(`Order not live (${order.cancelStatus}) – nothing planned`);
    return rep;
  }
  const cutPieces = await prisma.stockAllocation.aggregate({ where: { orderId, status: 'APPROVED', sourceKind: 'CUT_PIECE' }, _sum: { pcs: true } });
  rep.cutPieces = cutPieces._sum.pcs ?? 0;

  // 1. Cutting jobs (stock-based plan of the order).
  if (!opts.dry) {
    try {
      const { generateProductionPlan } = await import('./jobs');
      const j = await generateProductionPlan(orderId, user, 'INCREMENTAL');
      rep.jobs = `cutting jobs: ${j.fromStock} pcs on store bars, ${j.fromReceipts} pcs on received bars, ${j.pendingNewRm} pcs waiting for new RM (${j.kept} job(s) kept)`;
    } catch (e) {
      rep.jobs = `cutting jobs not updated: ${(e as Error).message.slice(0, 200)}`;
    }
  } else rep.jobs = 'cutting jobs: re-planned on apply (stock-based plan of the order)';

  // 2. Cards on the bars allocated to the order.
  const src = await allocatedBars(orderId);
  const keys = [...new Set(src.map((s) => s.sectionKey))];
  if (keys.length) {
    const [stock, plans, s, prio, masters] = await Promise.all([barStock(prisma, keys), openMfsPlans(orderId), getPlanSettings(), orderPriorities([orderId]), prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, label: true, kgPerM: true } })]);
    const available = new Map<string, number>();
    for (const [k, list] of stock) for (const b of list) available.set(`${k}|${b.lengthMm}`, b.available);
    const onMine = new Map<string, number>();
    for (const p of plans) for (const l of p.lines) onMine.set(`${l.sectionKey}|${l.barLengthMm}`, (onMine.get(`${l.sectionKey}|${l.barLengthMm}`) ?? 0) + l.qtyBars);
    const groups = mfsBarGroups(src, onMine, available);
    const label = new Map(masters.map((m) => [m.sectionKey, { label: m.label, kgPerM: m.kgPerM.toNumber() }]));
    rep.bars = groups.map((g) => ({ section: label.get(g.sectionKey)?.label ?? g.sectionKey, lengthMm: g.lengthMm, given: g.given, toPlan: g.bars, sources: g.sources.join('; '), note: g.note }));

    const taken = new Map<string, number>();
    const planned: Planned[] = [];
    const demandBy = new Map<string, Demand[]>();
    for (const k of keys) {
      const d = await openDemand(prisma, k, null, null, prio, { orderIds: [orderId], ...(opts.cap ? { detail: true } : {}) });
      if (!d.lines.length && d.draftBoms.length) rep.provisional = true;
      // Rule 244: an MC covering part of the order caps each line at the MC's share (pieces cut / on cards netted).
      const lines = opts.cap ? d.lines.map((x) => ({ ...x, open: opts.cap!(x) })).filter((x) => x.open > 0) : d.lines;
      const gates = await markGates(lines.map((x) => ({ orderId: x.orderId, markNo: x.markNo })));
      const held = lines.filter((x) => gates.get(`${x.orderId}|${up(x.markNo)}`)?.ok === false);
      for (const h of held) if (!rep.heldMarks.includes(h.markNo)) rep.heldMarks.push(h.markNo);
      demandBy.set(k, lines.filter((x) => !held.includes(x)));
    }
    if (opts.cap && opts.capNote) rep.notes.push(opts.capNote);
    for (const g of groups) {
      if (g.bars <= 0) continue;
      const avail = (demandBy.get(g.sectionKey) ?? []).map((d) => ({ ...d, open: d.open - (taken.get(d.key) ?? 0) })).filter((d) => d.open > 0);
      if (!avail.length) continue;
      const cut = planBars(g.lengthMm, g.bars, avail, s);
      if (!cut.pieces) continue;
      for (const [k, n] of cut.alloc) taken.set(k, (taken.get(k) ?? 0) + n);
      const lab = label.get(g.sectionKey);
      planned.push({ sectionKey: g.sectionKey, sectionLabel: lab?.label ?? g.sectionKey, kgPerM: lab?.kgPerM ?? null, lengthMm: g.lengthMm, sources: g.sources, cut, lines: avail.filter((d) => (cut.alloc.get(d.key) ?? 0) > 0) });
    }
    if (rep.provisional) rep.notes.push('Provisional – the BOM is not validated: no card until it is validated (Validate BOM).');
    if (rep.heldMarks.length) rep.notes.push(`Drawing not validated – left off the cards until validated: ${rep.heldMarks.slice(0, 8).join(', ')}${rep.heldMarks.length > 8 ? ' …' : ''}`);

    if (opts.dry) {
      rep.newCards = planned.map((p) => ({ plan: '(new)', card: '(would make)', section: p.sectionLabel, barLengthMm: p.lengthMm, bars: p.cut.barsUsed, pcs: p.cut.pieces, status: 'Would make', reasons: p.sources.join('; ') }));
    } else if (planned.length) {
      const planDate = nextWorkingDay(istToday());
      const res = await prisma.$transaction(
        async (tx) => {
          await lockPlans(tx);
          let plan = await tx.dailyPlan.findFirst({ where: { status: 'DRAFT', planDate: new Date(`${planDate}T00:00:00Z`), note: { contains: mfsMarker(orderId) } }, orderBy: { id: 'desc' } });
          if (!plan) {
            const n = await tx.dailyPlan.count({ where: { planDate: new Date(`${planDate}T00:00:00Z`) } });
            plan = await tx.dailyPlan.create({ data: { planNo: `DP-${planDate.replace(/-/g, '').slice(2)}-${n + 1}`, planDate: new Date(`${planDate}T00:00:00Z`), note: `Met from stock – PO ${order.poNumber} (${MFS_RULE}) ${mfsMarker(orderId)}`, createdBy: user.name, createdById: user.id || null } });
            await audit(tx, user, 'daily_plan', plan.id, 'ALL_FIELDS', 'NONE (New Record)', { planNo: plan.planNo, date: planDate, orderId, source: 'met from stock (rule 237)' });
          }
          const ctx = await appendContext(tx, plan, user, prio);
          let lineNo = (await tx.dailyPlanLine.aggregate({ where: { planId: plan.id }, _max: { lineNo: true } }))._max.lineNo ?? 0;
          const made: MfsCardRow[] = [];
          for (const p of planned) {
            const pl = await tx.dailyPlanLine.create({
              data: {
                planId: plan.id,
                lineNo: ++lineNo,
                item: order.poNumber,
                sectionKey: p.sectionKey,
                sectionLabel: p.sectionLabel,
                barLengthMm: p.lengthMm,
                qtyBars: p.cut.barsUsed,
                qtyKg: p.kgPerM ? r3(p.cut.barsUsed * (p.lengthMm / 1000) * p.kgPerM) : null,
                kgPerM: p.kgPerM,
                source: `met from stock: ${p.sources.join('; ')}`.slice(0, 500),
                remarks: `Order-wise card – met from stock, ${order.poNumber} (rule 237)`,
              },
            });
            const card = await writeCard(ctx, pl, sortOpen(p.lines), p.lines, p.cut, tagsOf(p.cut));
            made.push({ plan: plan.planNo, card: card.cardNo, section: p.sectionLabel, barLengthMm: p.lengthMm, bars: p.cut.barsUsed, pcs: p.cut.pieces, status: 'Draft', reasons: '' });
          }
          await audit(tx, user, 'daily_plan', plan.id, 'MET FROM STOCK (cards added)', null, made.map((m) => `${m.card} ${m.section} ${m.barLengthMm} mm × ${m.bars} → ${m.pcs} pcs`));
          await tx.execPlanLog.create({ data: { orderId, kind: 'ALLOCATION', status: 'PLANNED', recipient: FACTORY_OWNER_NAME, message: `Met from stock – production cards ${made.map((m) => m.card).join(', ')} on plan ${plan.planNo} (${planDate}): validate them to release (${MFS_RULE}).`.slice(0, 1000), createdByName: user.name } });
          return { made, cardIds: ctx.cardIds, warnings: ctx.warnings };
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
      rep.newCards = res.made;
      rep.notes.push(...res.warnings);
      rep.notes.push(...(await attachPartDrawings(res.cardIds, [orderId], user, true).catch((e: Error) => [`Part drawings not attached: ${e.message}`])));
    }
  } else rep.notes.push('No bars allocated to this order (store rows reserved to it / received bars given to it) – nothing to cut from stock.');

  // 3. Release attempt (gates never overridden).
  rep.cards = await releaseMfsPlans(orderId, { dry: !!opts.dry });
  if (rep.cutPieces) rep.notes.push(`${rep.cutPieces} pcs from cut pieces / finished parts are booked as cut ("From stock" entries, no cutting) – they go to the next stage.`);
  return rep;
}

/** One line for the issue message / notices. */
export function planReportText(r: MfsPlanReport): string {
  const made = r.newCards.length ? `cards ${r.newCards.map((c) => `${c.card} (${c.section} ${c.barLengthMm} mm × ${c.bars} → ${c.pcs} pcs)`).join(', ')}` : 'no new card';
  const rel = r.cards.filter((c) => c.status === 'Released').map((c) => c.card);
  const held = r.cards.filter((c) => c.status.startsWith('Draft')).map((c) => `${c.card}: ${c.reasons || 'draft'}`);
  return [
    `Production planning (met from stock): ${made}`,
    r.jobs,
    rel.length ? `released: ${rel.join(', ')}` : null,
    held.length ? `held (stay Draft): ${held.slice(0, 4).join(' | ')}${held.length > 4 ? ' …' : ''}` : null,
    ...r.notes.slice(0, 3),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Undo helper: the order's DRAFT met-from-stock plans with no production entered are discarded (re-planned after). */
export async function dropDraftMfsPlans(orderId: number, user: AuthUser, opts: { createdBy?: string } = {}): Promise<string[]> {
  const plans = await prisma.dailyPlan.findMany({ where: { status: 'DRAFT', note: { contains: mfsMarker(orderId) }, ...(opts.createdBy ? { createdBy: opts.createdBy } : {}) }, select: { id: true, planNo: true, cards: { select: { id: true } } } });
  const out: string[] = [];
  for (const p of plans) {
    const ids = p.cards.map((c) => c.id);
    const booked = ids.length ? await prisma.cardEntry.findFirst({ where: { cardId: { in: ids } }, select: { cardNo: true } }) : null;
    if (booked) {
      out.push(`${p.planNo} kept – production entered on ${booked.cardNo}`);
      continue;
    }
    await prisma.$transaction(async (tx) => {
      await lockPlans(tx);
      await tx.dailyPlan.delete({ where: { id: p.id } });
      await audit(tx, user, 'daily_plan', p.id, 'DELETED (met-from-stock draft discarded)', p.planNo, null);
    });
    out.push(`${p.planNo} (draft) discarded`);
  }
  return out;
}

/** Orders with an ISSUED primary indent (live) – the Maintenance job runs over them. */
export async function ordersWithIssuedIndent(): Promise<{ id: number; poNumber: string; indentNo: string }[]> {
  return prisma.$queryRaw<{ id: number; poNumber: string; indentNo: string }[]>(sql`
    SELECT DISTINCT ON (o.id) o.id, o.po_number AS "poNumber", i.indent_no AS "indentNo"
      FROM orders o JOIN rm_indents i ON i.order_id = o.id
     WHERE o.cancel_status IS NULL AND i.kind = 'PRIMARY' AND i.status = 'ISSUED'
     ORDER BY o.id, i.id DESC`);
}
