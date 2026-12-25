import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { can } from '@/lib/auth/permissions';
import { readyQty } from '@/lib/planning/prodStages';
import { markBuckets } from '@/lib/satya/stock';
import { capacityKgPerDay, capacityLevel, cardProblems, isPipelineStage, machinesForStage, machineToday, PIPELINE_STAGES, runningBill, stageCardNo, stageDef, stageOfOperation, type PipelineStage } from '@/lib/satya/stages';
import { dayReport, generateCards, planOptions, savePlan, saveEntry, setOperationMachine } from '@/modules/production/server/dailyPlan';
import { addRegisterEntry } from '@/modules/registers/server/mutations';
import { getFabReleases } from '@/modules/qa/server/phase2';
import { rateContractOn, vendorOptions } from '@/modules/vendor/server/master';
import { galvaniserList } from '@/modules/vendor/server/galvOptions';
import { loadOrderFacts, type OrderFacts } from './facts';
import { getSatyaSettings } from './settings';
import { computeOpenStock } from './openStock';
import { comingByStage, type ComingAtStage } from '@/lib/satya/stageNext';
import type { AttentionItem, MachineTodayRow, ProductionData, ReadyItem, StageCardView, StagePlanData } from '../types';

// Satya's Production tab (spec 7A): stage pipeline (kg), "Plan a stage" (same flow for every stage),
// machines today, needs attention, Phase 1 capacity bars, contractor running bill.
//  - Cutting: sections with open BOM balance and bars in the plant -> a Daily Plan + production cards
//    (existing generator), the machine is set on the cards' cutting operation.
//  - Holing / bending / welding / marking: released card lines with pieces done at the previous stage;
//    recorded qty is booked through the existing Production Entry (saveEntry).
//  - Stage inspection: marked (last stage done) pieces not yet offered; qty -> stage inspection register.
//  - Galvanising: only pieces cleared at hold point 4.1; the card creates the OUT challan (registers code);
//    recorded qty = pieces back (IN challan).
//  - Post-galvanising: pieces back from the galvaniser; recorded qty = checks passed (-> Ready).

const sql = Prisma.sql;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();

// ------------------------------------------------------------------ ready items per stage

interface Outstanding {
  byLine: Map<string, number>;
  byMark: Map<string, number>;
}

/** Pieces planned and not yet recorded on open stage cards (so the same pieces are not planned twice). */
async function outstanding(stage: PipelineStage): Promise<Outstanding> {
  const lines = await prisma.stageCardLine.findMany({ where: { card: { stage, status: 'OPEN', deletedAt: null } }, select: { orderId: true, markNo: true, cardLineId: true, plannedPcs: true, donePcs: true, card: { select: { operation: true } } } });
  const byLine = new Map<string, number>();
  const byMark = new Map<string, number>();
  for (const l of lines) {
    const left = Math.max(0, l.plannedPcs - l.donePcs);
    if (l.cardLineId) byLine.set(`${l.cardLineId}|${l.card.operation}`, (byLine.get(`${l.cardLineId}|${l.card.operation}`) ?? 0) + left);
    byMark.set(`${l.orderId}|${up(l.markNo)}`, (byMark.get(`${l.orderId}|${up(l.markNo)}`) ?? 0) + left);
  }
  return { byLine, byMark };
}

/** Machine stages: released, open card lines whose route has an operation of the stage, pieces ready. */
async function machineStageItems(stage: PipelineStage): Promise<ReadyItem[]> {
  const ops = stageDef(stage).ops as readonly string[];
  // Draft plans too (Puja 07-12-2026: entry allowed on a card with validation pending).
  const lines = await prisma.planCardLine.findMany({ where: { status: 'OPEN', card: { plan: { status: { in: ['DRAFT', 'RELEASED'] } } } }, include: { card: { select: { sectionKey: true, sectionLabel: true } } } });
  if (!lines.length) return [];
  const made = await prisma.$queryRaw<{ lineId: number; op: string; n: number }[]>(sql`SELECT card_line_id AS "lineId", operation AS op, coalesce(sum(qty_made), 0)::int AS n FROM production_entry WHERE card_line_id IN (${Prisma.join(lines.map((l) => l.id))}) GROUP BY 1, 2`);
  const madeBy = new Map(made.map((m) => [`${m.lineId}|${m.op}`, m.n]));
  const out = await outstanding(stage);
  const items: ReadyItem[] = [];
  for (const l of lines) {
    const route = ((l.processRoute as { op?: string }[]) ?? []).map((r) => String(r.op ?? ''));
    route.forEach((op, idx) => {
      if (!ops.includes(op) || idx === 0) return;
      const ready = readyQty({ planned: l.plannedPcs, made: madeBy.get(`${l.id}|${op}`) ?? 0, isFirst: false, prevMade: madeBy.get(`${l.id}|${route[idx - 1]}`) ?? 0 }) - (out.byLine.get(`${l.id}|${op}`) ?? 0);
      if (ready <= 0) return;
      const uw = l.unitWtKg?.toNumber() ?? null;
      items.push({ key: `cl:${l.id}:${op}`, orderId: l.orderId, poNumber: l.poNumber, party: l.client ?? '–', markNo: l.markNo, partCode: l.partCode, section: l.card.sectionLabel ?? l.card.sectionKey, lengthMm: l.cutLengthMm, operation: op, ready, unitWtKg: uw, readyKg: uw !== null ? r3(uw * ready) : null, note: `card ${l.cardNo}${l.routeHold ? ` · ${l.routeHold}` : ''}` });
    });
  }
  return items;
}

/** Open card lines (draft + released plans) -> pieces still to reach each machine stage (src/lib/satya/stageNext.ts). */
async function comingOnCards(orderId: number | null): Promise<Map<PipelineStage, ComingAtStage>> {
  const lines = await prisma.planCardLine.findMany({ where: { status: 'OPEN', ...(orderId ? { orderId } : {}), card: { plan: { status: { in: ['DRAFT', 'RELEASED'] } } } }, select: { id: true, processRoute: true, plannedPcs: true, unitWtKg: true } });
  if (!lines.length) return new Map();
  const made = await prisma.$queryRaw<{ lineId: number; op: string; n: number }[]>(sql`SELECT card_line_id AS "lineId", operation AS op, coalesce(sum(qty_made), 0)::int AS n FROM production_entry WHERE card_line_id IN (${Prisma.join(lines.map((l) => l.id))}) GROUP BY 1, 2`);
  const by = new Map<number, Record<string, number>>();
  for (const m of made) by.set(m.lineId, { ...(by.get(m.lineId) ?? {}), [m.op]: m.n });
  return comingByStage(
    lines.map((l) => ({ route: ((l.processRoute as { op?: string }[]) ?? []).map((r) => String(r.op ?? '')), planned: l.plannedPcs, made: by.get(l.id) ?? {}, unitWtKg: l.unitWtKg?.toNumber() ?? null })),
    (op) => {
      const st = stageOfOperation(op);
      return st && st !== 'CUTTING' ? st : null;
    },
  );
}

/** Mark stages (stage inspection, galvanising, post-galvanising) from the order facts. */
async function markStageItems(stage: PipelineStage, facts?: OrderFacts[]): Promise<ReadyItem[]> {
  const [s, orders, out] = await Promise.all([getSatyaSettings(), facts ? Promise.resolve(facts) : loadOrderFacts(), outstanding(stage)]);
  if (!orders.length) return [];
  const ids = orders.map((o) => o.orderId);
  const insp = await prisma.$queryRaw<{ orderId: number; mark: string; offered: number; accepted: number }[]>(sql`
    SELECT order_id AS "orderId", upper(btrim(mark_no)) AS mark, coalesce(sum(pieces_offered), 0)::int AS offered, coalesce(sum(pieces_accepted), 0)::int AS accepted
    FROM stage_inspections WHERE order_id IN (${Prisma.join(ids)}) AND mark_no IS NOT NULL GROUP BY 1, 2`);
  const inspBy = new Map(insp.map((i) => [`${i.orderId}|${i.mark}`, i]));
  const items: ReadyItem[] = [];
  for (const o of orders) {
    let rel: Awaited<ReturnType<typeof getFabReleases>> | null = null;
    if (stage === 'GALVANISING' && o.marks.some((m) => (inspBy.get(`${o.orderId}|${m.markNo}`)?.accepted ?? 0) > m.galvOut)) rel = await getFabReleases(o.orderId).catch(() => null);
    const gated = !!rel && rel.hasQap && rel.hasCheckpoint && !rel.orderReleased;
    for (const m of o.marks) {
      const k = `${o.orderId}|${m.markNo}`;
      const b = markBuckets(m, s.readyDefinition);
      const route = m.route.filter((op) => op !== 'THREADING');
      const lastOp = route.length > 1 ? route[route.length - 1] : (m.made.NUMBERING ?? 0) > 0 ? 'NUMBERING' : null;
      const lastDone = lastOp ? Math.min(b.cut, m.made[lastOp] ?? 0) : b.cut;
      const i = inspBy.get(k);
      let ready = 0;
      let note: string | null = null;
      // Rejected pieces of the latest inspection are "for modification"; earlier rejections come back for re-offer.
      if (stage === 'STAGE_INSPECTION') ready = lastDone - (i?.accepted ?? 0) - m.rejectedOpen;
      else if (stage === 'GALVANISING') {
        if (gated) {
          const r = rel!.byMark.find((x) => x.markNo === m.markNo);
          ready = Math.min((r?.released ?? 0) - (r?.sent ?? 0), (i?.accepted ?? 0) - m.galvOut);
          note = 'cleared at hold point 4.1';
        } else {
          ready = (i?.accepted ?? 0) - m.galvOut;
          note = rel?.orderReleased ? '4.1 released for the order' : rel && !rel.hasQap ? 'no QAP on the order' : 'stage inspection accepted';
        }
      } else if (stage === 'POST_GALV') ready = m.galvIn - m.postChecked;
      ready -= out.byMark.get(k) ?? 0;
      if (ready <= 0) continue;
      items.push({ key: `m:${o.orderId}:${m.markNo}`, orderId: o.orderId, poNumber: o.poNumber, party: o.party, markNo: m.markNo, partCode: m.partCode, section: m.sectionLabel ?? m.sectionKey ?? '–', lengthMm: m.lengthMm, operation: null, ready, unitWtKg: m.unitWtKg, readyKg: m.unitWtKg !== null ? r3(m.unitWtKg * ready) : null, note });
    }
  }
  return items;
}

export async function readyItems(stage: PipelineStage, facts?: OrderFacts[]): Promise<ReadyItem[]> {
  if (stage === 'CUTTING' || stage === 'READY') return [];
  return stageDef(stage).machine ? machineStageItems(stage) : markStageItems(stage, facts);
}

// ------------------------------------------------------------------ machines / capacity

async function machineRows(): Promise<MachineTodayRow[]> {
  const [s, machines, rep, cards] = await Promise.all([
    getSatyaSettings(),
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] }),
    dayReport(istToday()).catch(() => null),
    prisma.stageCard.findMany({ where: { deletedAt: null, machineId: { not: null }, OR: [{ status: 'OPEN' }, { cardDate: new Date(`${istToday()}T00:00:00Z`) }] }, include: { lines: true, entries: { where: { entryDate: new Date(`${istToday()}T00:00:00Z`) } } } }),
  ]);
  return machines.map((m) => {
    const rr = (rep?.machines ?? []).filter((x) => x.machineCode === m.code);
    let planned = rr.reduce((a, x) => a + (x.plannedKg ?? 0), 0);
    let madeKg = rr.reduce((a, x) => a + (x.madeKg ?? 0), 0);
    // Stage cards on this machine not booked through production cards (they book via saveEntry -> already in made).
    for (const c of cards.filter((c) => c.machineId === m.id && c.lines.every((l) => !l.cardLineId))) {
      planned += c.lines.reduce((a, l) => a + Math.max(0, l.plannedPcs - l.donePcs) * (l.unitWtKg?.toNumber() ?? 0), 0);
      madeKg += c.entries.reduce((a, e) => a + (e.kg?.toNumber() ?? 0), 0);
    }
    const t = machineToday(planned, madeKg, s.machineBehindPct);
    const cap = capacityKgPerDay({ capacityQty: m.capacityQty?.toNumber() ?? null, capacityUnit: m.capacityUnit, shiftsPerDay: m.shiftsPerDay });
    const load = cards.filter((c) => c.machineId === m.id && c.status === 'OPEN').reduce((a, c) => a + c.lines.reduce((x, l) => x + Math.max(0, l.plannedPcs - l.donePcs) * (l.unitWtKg?.toNumber() ?? 0), 0), 0) + rr.reduce((a, x) => a + Math.max(0, (x.plannedKg ?? 0) - (x.madeKg ?? 0)), 0);
    const c = capacityLevel(load, cap, { amberPct: s.capacityAmberPct, redPct: s.capacityRedPct });
    return { machineId: m.id, code: m.code, name: m.name, operation: m.operation, stage: stageOfOperation(m.operation), plannedKg: r3(planned), madeKg: r3(madeKg), pct: t.pct, level: t.level, capacityKg: cap, loadKg: r3(load), capacityPct: c.pct, capacityLevel: c.level };
  });
}

// ------------------------------------------------------------------ cards

async function cardViews(where: Prisma.StageCardWhereInput, money: boolean): Promise<StageCardView[]> {
  const cards = await prisma.stageCard.findMany({ where: { deletedAt: null, ...where }, include: { lines: true, entries: true }, orderBy: { id: 'desc' }, take: 200 });
  const orderIds = [...new Set(cards.flatMap((c) => c.lines.map((l) => l.orderId)))];
  const po = new Map((orderIds.length ? await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true } }) : []).map((o) => [o.id, o.poNumber]));
  const partyIds = [...new Set(cards.map((c) => c.contractorPartyId).filter((x): x is number => !!x))];
  const party = new Map((partyIds.length ? await prisma.partyMaster.findMany({ where: { id: { in: partyIds } }, select: { id: true, name: true } }) : []).map((p) => [p.id, p.name]));
  return cards.map((c) => {
    const kgOf = (l: (typeof c.lines)[number], n: number) => n * (l.unitWtKg?.toNumber() ?? 0);
    const bill = c.operatorKind === 'CONTRACTOR' ? runningBill(c.entries.map((e) => ({ kg: e.kg?.toNumber() ?? null, rate: c.contractorRatePerKg?.toNumber() ?? null }))) : null;
    return {
      id: c.id,
      cardNo: c.cardNo,
      stage: c.stage as PipelineStage,
      operation: c.operation,
      machineCode: c.machineCode,
      operatorKind: c.operatorKind,
      operatorName: c.operatorName,
      contractor: c.contractorPartyId ? (party.get(c.contractorPartyId) ?? `#${c.contractorPartyId}`) : null,
      status: c.status,
      cardDate: c.cardDate.toISOString().slice(0, 10),
      planId: c.planId,
      galvChallanId: c.galvChallanId,
      plannedKg: r3(c.lines.reduce((a, l) => a + kgOf(l, l.plannedPcs), 0)),
      doneKg: r3(c.lines.reduce((a, l) => a + kgOf(l, l.donePcs), 0)),
      bill: bill ? (money ? bill : { ...bill, amountRs: null }) : null,
      lines: c.lines.map((l) => ({ id: l.id, orderId: l.orderId, poNumber: po.get(l.orderId) ?? `#${l.orderId}`, markNo: l.markNo, partCode: l.partCode, section: l.sectionLabel ?? l.sectionKey, lengthMm: l.lengthMm, planned: l.plannedPcs, done: l.donePcs, unitWtKg: l.unitWtKg?.toNumber() ?? null })),
    };
  });
}

export async function productionData(role: string, orderId: number | null): Promise<ProductionData> {
  const money = can(role, 'money.view');
  const facts = await loadOrderFacts(orderId ? [orderId] : undefined);
  const s = await getSatyaSettings();
  const filt = (items: ReadyItem[]) => (orderId ? items.filter((i) => i.orderId === orderId) : items);
  const [opts, holing, bending, welding, annealing, marking, si, galv, post, machines, attention, cards] = await Promise.all([
    planOptions().catch(() => null),
    readyItems('HOLING'),
    readyItems('BENDING'),
    readyItems('WELDING'),
    readyItems('ANNEALING'),
    readyItems('MARKING'),
    readyItems('STAGE_INSPECTION', facts),
    readyItems('GALVANISING', facts),
    readyItems('POST_GALV', facts),
    machineRows(),
    attentionList(),
    cardViews(orderId ? { status: 'OPEN', lines: { some: { orderId } } } : { status: 'OPEN' }, money),
  ]);
  let readyKg = 0;
  for (const o of facts) {
    const g = o.marks.reduce((a, m) => a + markBuckets(m, s.readyDefinition).ready * (m.unitWtKg ?? 0), 0);
    readyKg += Math.max(0, g - o.dispatchedKg);
  }
  const sum = (l: ReadyItem[]) => r3(filt(l).reduce((a, i) => a + (i.readyKg ?? 0), 0));
  const by: Record<PipelineStage, { kg: number; items: number }> = {
    CUTTING: { kg: r3(orderId ? 0 : (opts?.sections ?? []).reduce((a, x) => a + (x.openKg ?? 0), 0)), items: opts?.sections.length ?? 0 },
    HOLING: { kg: sum(holing), items: filt(holing).length },
    BENDING: { kg: sum(bending), items: filt(bending).length },
    WELDING: { kg: sum(welding), items: filt(welding).length },
    ANNEALING: { kg: sum(annealing), items: filt(annealing).length },
    MARKING: { kg: sum(marking), items: filt(marking).length },
    STAGE_INSPECTION: { kg: sum(si), items: filt(si).length },
    GALVANISING: { kg: sum(galv), items: filt(galv).length },
    POST_GALV: { kg: sum(post), items: filt(post).length },
    READY: { kg: r3(readyKg), items: facts.length },
  };
  for (const m of machines) if (m.level === 'red') attention.push({ kind: 'Machine behind plan', text: `${m.code} ${m.name}: made ${m.madeKg} kg of ${m.plannedKg} kg planned (${m.pct}%)`, href: '/production/daily/list' });
  // What comes next (Puja 07-12-2026): pieces on cards still to reach each stage, and the stage they wait for.
  const coming = await comingOnCards(orderId).catch(() => new Map<PipelineStage, ComingAtStage>());
  const prevLabel: Partial<Record<PipelineStage, string>> = { STAGE_INSPECTION: 'fabrication (cutting → marking)', GALVANISING: 'stage inspection', POST_GALV: 'galvanising' };
  for (const st of ['STAGE_INSPECTION', 'GALVANISING', 'POST_GALV'] as const) {
    // Mark stages: BOM pieces not yet past the stage (from the order facts) less what is ready now.
    let kg = 0;
    for (const o of orderId ? facts.filter((x) => x.orderId === orderId) : facts)
      for (const m of o.marks) {
        const past = st === 'POST_GALV' ? m.postChecked : m.galvOut;
        kg += Math.max(0, m.bomQty - past) * (m.unitWtKg ?? 0);
      }
    kg = r3(Math.max(0, kg - by[st].kg));
    if (kg > 0) coming.set(st, { kg, pcs: 0, waitingFor: [prevLabel[st]!] });
  }
  const pipeline = PIPELINE_STAGES.map((st) => ({ key: st.key, label: st.label, ...by[st.key], comingKg: coming.get(st.key)?.kg ?? 0, comingAfter: coming.get(st.key)?.waitingFor[0] ?? null }));
  const { stageShare } = await import('@/lib/satya/stageShare');
  const share = stageShare(orderId ? facts.filter((o) => o.orderId === orderId) : facts, pipeline.map((p) => ({ key: p.key, label: p.label, kg: p.kg })));
  return { pipeline, share, machines, attention, cards, money, canEdit: can(role, 'production.edit') };
}

async function attentionList(): Promise<AttentionItem[]> {
  const [heldCards, draftDrawings, draftBoms, ncrs, exceptions, requests] = await Promise.all([
    prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM production_card c JOIN daily_plan p ON p.plan_id = c.plan_id
      JOIN LATERAL (SELECT result FROM ai_double_checks a WHERE a.kind = 'CARD' AND a.ref_id = c.card_id ORDER BY a.id DESC LIMIT 1) k ON TRUE
      WHERE p.status = 'DRAFT' AND c.status <> 'CLOSED' AND k.result = 'FAIL'`).then((r) => r[0]?.n ?? 0).catch(() => 0),
    prisma.fabDrawingSet.count({ where: { status: 'DRAFT', orderId: { not: null } } }).catch(() => 0),
    prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM (SELECT DISTINCT ON (u.order_id) u.status FROM bom_uploads u JOIN orders o ON o.id = u.order_id WHERE o.cancel_status IS NULL ORDER BY u.order_id, u.id DESC) x WHERE x.status <> 'CORRECT'`).then((r) => r[0]?.n ?? 0).catch(() => 0),
    prisma.qaNcr.count({ where: { status: 'OPEN' } }).catch(() => 0),
    prisma.dailyException.count({ where: { status: 'OPEN' } }),
    prisma.approvalRequest.count({ where: { type: { in: ['STOCK_REASSIGN', 'STOCK_ALLOCATION'] }, status: 'PENDING' } }),
  ]);
  const out: AttentionItem[] = [];
  if (heldCards) out.push({ kind: 'Open flags', text: `${heldCards} cutting card(s) held by the double check`, href: '/production/plan' });
  if (draftDrawings) out.push({ kind: 'Unvalidated drawings', text: `${draftDrawings} fabrication drawing set(s) still draft`, href: '/production/drawings' });
  if (draftBoms) out.push({ kind: 'Unvalidated BOM', text: `${draftBoms} open order BOM(s) not validated – not planned`, href: '/orders' });
  if (ncrs) out.push({ kind: 'Open flags', text: `${ncrs} open NCR(s) (F-10)`, href: '/production/ncr' });
  if (exceptions) out.push({ kind: 'Open flags', text: `${exceptions} production exception(s) (over plan / unplanned)`, href: '/production/daily/map' });
  if (requests) out.push({ kind: 'Awaiting Puja', text: `${requests} reassign / from-stock request(s) awaiting Puja`, href: '/production/approval-requests' });
  return out;
}

export async function stagePlanData(stageIn: unknown, orderId: number | null, role = ''): Promise<StagePlanData> {
  if (!isPipelineStage(stageIn) || stageIn === 'READY') throw new UserError('Choose a stage to plan.');
  const stage = stageIn;
  const [items, mrows, all, contractors, galvanisers, operators] = await Promise.all([
    readyItems(stage),
    machineRows(),
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] }),
    vendorOptions(['FAB_CONTRACTOR', 'JOB_WORKER']).catch(() => []),
    // Fix 20: galvanisers with a GI master contract only (Admin also "other").
    galvaniserList(role).catch(() => []),
    prisma.$queryRaw<{ name: string }[]>(sql`SELECT DISTINCT operator_name AS name FROM (SELECT operator_name FROM production_entry WHERE operator_name IS NOT NULL ORDER BY entered_at DESC LIMIT 500) x UNION SELECT name FROM contractor_workers WHERE active`).catch(() => []),
  ]);
  const mBy = new Map(mrows.map((m) => [m.machineId, m]));
  const today = istToday();
  const contr = await Promise.all(contractors.map(async (c) => ({ id: c.id, name: c.name, ratePerKg: (await rateContractOn(prisma, c.id, today).catch(() => null))?.rate?.toNumber() ?? null })));
  let startNow: StagePlanData['startNow'] = null;
  let cutting: StagePlanData['cutting'] = [];
  if (stage === 'CUTTING') {
    const [os, opts] = await Promise.all([computeOpenStock().catch(() => null), planOptions()]);
    startNow = os ? { summary: os.summary, allocations: os.allocations } : null;
    cutting = opts.sections.map((x) => ({ sectionKey: x.sectionKey, label: x.label, openPieces: x.openPieces, openKg: x.openKg, orders: x.orders, bars: x.bars.filter((b) => b.available > 0).map((b) => ({ lengthMm: b.lengthMm, available: b.available, source: b.source })) }));
  }
  return {
    stage,
    items: orderId ? items.filter((i) => i.orderId === orderId) : items,
    machines: machinesForStage(stage, all).map((m) => {
      const r = mBy.get(m.id);
      return { id: m.id, code: m.code, name: m.name, operation: m.operation, loadKg: r?.loadKg ?? 0, capacityKg: r?.capacityKg ?? null, capacityPct: r?.capacityPct ?? null, level: r?.capacityLevel ?? 'grey' };
    }),
    contractors: contr,
    galvanisers: galvanisers.map((g) => ({ id: g.id, name: g.name })),
    operators: operators.map((o) => o.name).filter(Boolean).sort(),
    startNow,
    cutting,
  };
}

async function nextCardNo(tx: Prisma.TransactionClient, date: string) {
  const prefix = stageCardNo(date, 0).replace(/0$/, '');
  const n = await tx.stageCard.count({ where: { cardNo: { startsWith: prefix } } });
  return stageCardNo(date, n + 1);
}

/**
 * Create a stage card: ticked ready lines + machine (machine stages) + operator. Phase 1: no card without
 * machine and operator. Cutting builds a Daily Plan and its production cards; galvanising creates the
 * OUT challan (hold point 4.1 is enforced by the registers code).
 */
export async function createStageCard(input: Record<string, unknown>, user: AuthUser) {
  const stage = input.stage;
  if (!isPipelineStage(stage) || stage === 'READY') throw new UserError('Choose a stage to plan.');
  const machineId = Number(input.machineId) > 0 ? Number(input.machineId) : null;
  const operatorKind = String(input.operatorKind ?? '');
  const contractorPartyId = Number(input.contractorPartyId) > 0 ? Number(input.contractorPartyId) : null;
  let operatorName = String(input.operatorName ?? '').trim().slice(0, 100);
  const date = istToday();
  const machine = machineId ? await prisma.machine.findUnique({ where: { id: machineId } }) : null;
  if (machineId && (!machine || !machine.active)) throw new UserError('Machine not found or not working.');
  if (machine && !machinesForStage(stage, [machine]).length) throw new UserError(`${machine.code} is not a ${stageDef(stage).label.toLowerCase()} machine.`);
  let rate: number | null = null;
  if (contractorPartyId) {
    const p = await prisma.partyMaster.findUnique({ where: { id: contractorPartyId }, select: { name: true } });
    if (!p) throw new UserError('Contractor not found.');
    if (operatorKind === 'CONTRACTOR' && !operatorName) operatorName = p.name;
    rate = (await rateContractOn(prisma, contractorPartyId, date).catch(() => null))?.rate?.toNumber() ?? null;
  }

  // ---- cutting: Daily Plan lines (section + bar length + bars) -> production cards
  if (stage === 'CUTTING') {
    const bars = (Array.isArray(input.bars) ? input.bars : []) as Record<string, unknown>[];
    const problems = cardProblems({ stage, machineId, operatorKind, operatorName, contractorPartyId, lines: bars.map((b) => ({ pcs: Number(b.qtyBars), ready: Number(b.qtyBars) })) });
    if (problems.length) throw new UserError(problems.join(' '));
    const plan = await savePlan({ date, lines: bars.map((b) => ({ sectionKey: b.sectionKey, barLengthMm: Number(b.barLengthMm), qtyBars: Number(b.qtyBars) })), note: `Plan a stage – cutting (${operatorName})` }, user);
    const gen = await generateCards(plan.planId, user);
    const ops = await prisma.cardOperation.findMany({ where: { card: { planId: plan.planId }, operation: { in: ['CROPPING', 'SHEARING'] } } });
    const warnings = [...gen.warnings];
    for (const op of ops) {
      if (op.operation !== machine!.operation) {
        warnings.push(`${op.cardNo}: needs ${op.operation.toLowerCase()} – ${machine!.code} not set (choose on the Daily Plan).`);
        continue;
      }
      await setOperationMachine(op.id, machine!.id, user);
    }
    const lines = await prisma.planCardLine.findMany({ where: { card: { planId: plan.planId } } });
    const card = await prisma.$transaction(async (tx) => {
      const c = await tx.stageCard.create({
        data: {
          cardNo: await nextCardNo(tx, date),
          stage,
          operation: machine!.operation,
          machineId: machine!.id,
          machineCode: machine!.code,
          operatorKind,
          operatorName,
          contractorPartyId,
          contractorRatePerKg: rate,
          planId: plan.planId,
          note: `Daily plan ${plan.planNo}`,
          createdById: user.id,
          createdByName: user.name,
          lines: { create: lines.map((l) => ({ orderId: l.orderId, markNo: l.markNo, cardLineId: l.id, sectionKey: null, sectionLabel: null, lengthMm: l.cutLengthMm, partCode: l.partCode, plannedPcs: l.plannedPcs, unitWtKg: l.unitWtKg })) },
        },
      });
      await tx.editLog.create({ data: { tableName: 'stage_cards', recordId: c.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ stage, plan: plan.planNo, machine: machine!.code, operatorKind, operatorName, contractorPartyId }), ...auditUser(user) } });
      return c;
    });
    return { id: card.id, cardNo: card.cardNo, planNo: plan.planNo, cards: gen.cards, warnings };
  }

  // ---- later stages: ticked ready items
  const ticks = (Array.isArray(input.lines) ? input.lines : []) as Record<string, unknown>[];
  const items = new Map((await readyItems(stage)).map((i) => [i.key, i]));
  const chosen = ticks.map((t) => ({ item: items.get(String(t.key)), pcs: Number(t.pcs), key: String(t.key) }));
  const missing = chosen.filter((c) => !c.item);
  if (missing.length) throw new UserError(`Not ready for ${stageDef(stage).label.toLowerCase()} any more: ${missing.map((m) => m.key).join(', ')} – reload.`);
  const problems = cardProblems({ stage, machineId, operatorKind, operatorName, contractorPartyId, lines: chosen.map((c) => ({ pcs: c.pcs, ready: c.item!.ready })) });
  if (stage === 'GALVANISING' && !contractorPartyId) problems.push('Pick the galvaniser (vendor master).');
  if (problems.length) throw new UserError(problems.join(' '));
  const op = stageDef(stage).machine ? machine!.operation : null;
  const wrongOp = chosen.filter((c) => op && c.item!.operation !== op && !(machine!.processes ?? []).map(up).includes(c.item!.operation ?? ''));
  if (wrongOp.length) throw new UserError(`${machine!.code} does ${op?.toLowerCase()}; these lines need another operation: ${wrongOp.map((w) => `${w.item!.markNo} (${w.item!.operation})`).join(', ')}.`);

  // Galvanising: OUT challan per order through the registers code (4.1 hold point checked there).
  const challans: number[] = [];
  if (stage === 'GALVANISING') {
    const challanNo = String(input.challanNo ?? '').trim();
    if (!challanNo) throw new UserError('Galvanising challan no. is required.');
    const byOrder = new Map<number, { markNo: string; pieces: number }[]>();
    for (const c of chosen) byOrder.set(c.item!.orderId, [...(byOrder.get(c.item!.orderId) ?? []), { markNo: c.item!.markNo, pieces: c.pcs }]);
    for (const [oid, lines] of byOrder) {
      const r = await addRegisterEntry('galv', oid, { direction: 'OUT', challanNo, date, vendorId: contractorPartyId, lines, blackWtKg: r3(chosen.filter((c) => c.item!.orderId === oid).reduce((a, c) => a + c.pcs * (c.item!.unitWtKg ?? 0), 0)) || null, remarks: `Plan a stage – galvanising (${user.name})` }, user, challans.length > 0);
      challans.push(r.id);
    }
  }
  const card = await prisma.$transaction(async (tx) => {
    const c = await tx.stageCard.create({
      data: {
        cardNo: await nextCardNo(tx, date),
        stage,
        operation: op,
        machineId: machine?.id ?? null,
        machineCode: machine?.code ?? null,
        operatorKind,
        operatorName,
        contractorPartyId,
        contractorRatePerKg: stage === 'GALVANISING' ? null : rate,
        galvChallanId: challans[0] ?? null,
        note: challans.length > 1 ? `Galvanising challans #${challans.join(', #')}` : null,
        createdById: user.id,
        createdByName: user.name,
        lines: {
          create: chosen.map((x) => ({
            orderId: x.item!.orderId,
            markNo: x.item!.markNo,
            cardLineId: x.key.startsWith('cl:') ? Number(x.key.split(':')[1]) : null,
            sectionLabel: x.item!.section,
            lengthMm: x.item!.lengthMm,
            partCode: x.item!.partCode,
            plannedPcs: x.pcs,
            unitWtKg: x.item!.unitWtKg,
          })),
        },
      },
    });
    await tx.editLog.create({ data: { tableName: 'stage_cards', recordId: c.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ stage, machine: machine?.code ?? null, operatorKind, operatorName, contractorPartyId, lines: chosen.map((x) => `${x.item!.poNumber} ${x.item!.markNo} ×${x.pcs}`), challans }), ...auditUser(user) } });
    return c;
  });
  return { id: card.id, cardNo: card.cardNo, challans, warnings: [] as string[] };
}

/**
 * Record qty on a stage card line: moves the pieces to the next stage. Machine stages book through the
 * existing Production Entry; stage inspection -> stage inspection register; galvanising -> IN challan;
 * post-galvanising -> checks passed (Ready). Contractor cards build the running bill (kg x rate).
 */
export async function recordStageQty(input: Record<string, unknown>, user: AuthUser) {
  const lineId = Number(input.lineId);
  const qty = Number(input.qty);
  if (!Number.isInteger(qty) || qty <= 0) throw new UserError('Qty must be a whole number above 0.');
  const line = await prisma.stageCardLine.findUnique({ where: { id: lineId }, include: { card: true } });
  if (!line || line.card.deletedAt) throw new UserError('Card line not found.');
  const c = line.card;
  if (c.status !== 'OPEN') throw new UserError(`${c.cardNo} is closed.`);
  const date = String(input.date ?? '').trim() || istToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > istToday()) throw new UserError('Date: today or earlier.');
  const shift = String(input.shift ?? 'A').trim().toUpperCase() || 'A';
  const rejected = Math.max(0, Number(input.rejected) || 0);
  if (c.stage !== 'STAGE_INSPECTION' && line.donePcs + qty > line.plannedPcs) throw new UserError(`Only ${line.plannedPcs - line.donePcs} piece(s) left on this line.`);
  if (c.stage === 'STAGE_INSPECTION' && line.donePcs + qty + rejected > line.plannedPcs) throw new UserError(`Only ${line.plannedPcs - line.donePcs} piece(s) left to inspect on this line.`);
  let ref: string | null = null;
  let peId: number | null = null;
  const stage = c.stage as PipelineStage;
  if (stage === 'CUTTING' || stageDef(stage).machine) {
    if (!line.cardLineId || !c.machineId || !c.operation) throw new UserError('This line has no production card line / machine.');
    const r = await saveEntry({ cardLineId: line.cardLineId, machineId: c.machineId, operation: c.operation, qty, date, shift, operatorName: c.operatorName, remark: `Stage card ${c.cardNo}` }, user);
    ref = `production entry #${r.entryId}`;
    peId = r.entryId;
  } else if (stage === 'STAGE_INSPECTION') {
    const r = await addRegisterEntry('stage', line.orderId, { date, stage: 'Stage inspection', markNo: line.markNo, piecesOffered: qty + rejected, piecesAccepted: qty, piecesRejected: rejected, inspector: c.operatorName, remarks: `Stage card ${c.cardNo}` }, user);
    ref = `stage inspection #${r.id}`;
  } else if (stage === 'GALVANISING') {
    const challanNo = String(input.challanNo ?? '').trim();
    if (!challanNo) throw new UserError('IN challan no. is required.');
    const r = await addRegisterEntry('galv', line.orderId, { direction: 'IN', challanNo, date, vendorId: c.contractorPartyId, lines: [{ markNo: line.markNo, pieces: qty }], galvWtKg: input.galvWtKg ?? null, remarks: `Stage card ${c.cardNo}` }, user);
    ref = `galvanising IN #${r.id}`;
  } else ref = 'post-galvanising checks passed';
  const kg = line.unitWtKg ? r3(line.unitWtKg.toNumber() * qty) : null;
  await prisma.$transaction(async (tx) => {
    const done = line.donePcs + qty + (stage === 'STAGE_INSPECTION' ? rejected : 0);
    await tx.stageCardLine.update({ where: { id: line.id }, data: { donePcs: done } });
    const e = await tx.stageCardEntry.create({ data: { cardId: c.id, lineId: line.id, entryDate: new Date(`${date}T00:00:00Z`), shift, qty, kg, operatorName: c.operatorName, productionEntriesId: peId, ref, createdById: user.id, createdByName: user.name } });
    await tx.editLog.create({ data: { tableName: 'stage_card_entries', recordId: e.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ card: c.cardNo, mark: line.markNo, qty, rejected, kg, ref }), ...auditUser(user) } });
    const all = await tx.stageCardLine.findMany({ where: { cardId: c.id }, select: { plannedPcs: true, donePcs: true } });
    if (all.every((l) => l.donePcs >= l.plannedPcs)) {
      await tx.stageCard.update({ where: { id: c.id }, data: { status: 'CLOSED', closedAt: new Date() } });
      await tx.editLog.create({ data: { tableName: 'stage_cards', recordId: c.id, fieldName: 'status', oldValue: 'OPEN', newValue: 'CLOSED (all recorded)', ...auditUser(user) } });
    }
  });
  return { ref };
}

/** Close a card (balance not to be made) or cancel it (soft delete, reason logged). */
export async function closeStageCard(id: number, reasonIn: unknown, cancel: boolean, user: AuthUser) {
  const reason = String(reasonIn ?? '').trim().slice(0, 500);
  if (reason.length < 3) throw new UserError('Give the reason.');
  const c = await prisma.stageCard.findUnique({ where: { id }, include: { entries: { select: { id: true } } } });
  if (!c || c.deletedAt) throw new UserError('Card not found.');
  if (cancel && c.entries.length) throw new UserError('Qty is already recorded on this card – close it instead.');
  await prisma.$transaction(async (tx) => {
    await tx.stageCard.update({ where: { id }, data: cancel ? { deletedAt: new Date(), deletedReason: reason, status: 'CLOSED' } : { status: 'CLOSED', closedAt: new Date(), note: `${c.note ?? ''} Closed: ${reason}`.trim() } });
    await tx.editLog.create({ data: { tableName: 'stage_cards', recordId: id, fieldName: cancel ? 'deleted_at' : 'status', oldValue: c.status, newValue: `${cancel ? 'CANCELLED' : 'CLOSED'}: ${reason}`, ...auditUser(user) } });
  });
  return { id };
}

/** Contractor running bills (recorded kg x fixed rate), per contractor – for Tally job-work reconciliation. */
export async function contractorBills(money: boolean) {
  const cards = await prisma.stageCard.findMany({ where: { deletedAt: null, operatorKind: 'CONTRACTOR' }, include: { entries: true } });
  const by = new Map<number, { kg: number; amountRs: number | null; unpricedKg: number; cards: number }>();
  for (const c of cards) {
    if (!c.contractorPartyId) continue;
    const b = runningBill(c.entries.map((e) => ({ kg: e.kg?.toNumber() ?? null, rate: c.contractorRatePerKg?.toNumber() ?? null })));
    const cur = by.get(c.contractorPartyId) ?? { kg: 0, amountRs: 0, unpricedKg: 0, cards: 0 };
    by.set(c.contractorPartyId, { kg: r3(cur.kg + b.kg), amountRs: (cur.amountRs ?? 0) + (b.amountRs ?? 0), unpricedKg: r3(cur.unpricedKg + b.unpricedKg), cards: cur.cards + 1 });
  }
  const names = new Map((by.size ? await prisma.partyMaster.findMany({ where: { id: { in: [...by.keys()] } }, select: { id: true, name: true } }) : []).map((p) => [p.id, p.name]));
  return [...by].map(([id, b]) => ({ partyId: id, name: names.get(id) ?? `#${id}`, ...b, amountRs: money ? Math.round((b.amountRs ?? 0) * 100) / 100 : null }));
}

export { cardViews };
