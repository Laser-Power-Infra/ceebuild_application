import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { isNotFabricated } from '@/lib/bom/checks';
import { clientLabel } from '@/lib/orders/clientRef';
import { processOfOperation } from '@/lib/orderExec/capacity';
import { numSetting } from '@/lib/orderExec/settings';
import { routeFromRegister } from '@/lib/planning/dailyPlan';
import { cutStep } from '@/lib/planning/jobSteps';
import { isOperation, OUTSIDE_OK_OPS, type Operation } from '@/lib/planning/machines';
import { machineDayCapacity, machineDays, nextWorkDays, stageBalance, type DayItem, type DayMachine, type MachineDayResult } from '@/lib/planning/machineDays';
import { CUT_STAGES, orderRoute, plannedRoute } from '@/lib/planning/prodStages';
import { getPlanSettings } from '@/modules/settings/server';
import { execSettings, istToday, openOrders } from '@/modules/orderExec/server/common';
import { orderPriorities } from './priority';
import { markPriorityMap } from './markPriority';
import { markPriorityAt } from '@/lib/planning/markPriority';
import { suppliedOfMarks } from '@/lib/satya/openNeed';
import { madeByOrderMark } from './suppliedSoFar';

// Machine plan – next 5 days (Puja 06-12-2026, point 8 + "plan machine-wise first, daily capacity assessment for 5
// days"). Assessment only: nothing is saved, production cards still come from the daily plan.
//
// Open demand is read here (not from dailyPlan.ts's openDemand, which gives the cutting balance only; its BOM query is
// copied in short): the latest validated ("CORRECT") BOM of each open order, per mark: BOM pieces (bought-outs left out) less the pieces made at each
// stage (production_entries, card entries are booked there too; the pieces supplied count as made at every stage –
// rule 235, stageBalance). Route per mark = edited route > route on its latest
// production card (from the drawing steps) > register PROCESS ROUTE > cutting only (plannedRoute order).

const sql = Prisma.sql;
const upper = (s: string) => s.trim().toUpperCase();
const num = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());

/** Machine master operation / process text -> plan operation. */
function opOf(text: string): Operation | null {
  const o = upper(text);
  if (isOperation(o)) return o;
  if (/CROP|SAW/.test(o)) return 'CROPPING';
  if (/SHEAR|CUT/.test(o)) return 'SHEARING';
  if (/PUNCH/.test(o)) return 'PUNCHING';
  if (/DRILL/.test(o)) return 'DRILLING';
  if (/NOTCH/.test(o)) return 'NOTCHING';
  if (/BEND|PRESS/.test(o)) return 'BENDING';
  if (/WELD/.test(o)) return 'WELDING';
  if (/THREAD/.test(o)) return 'THREADING';
  if (/NUMBER|MARKING|STAMP/.test(o)) return 'NUMBERING';
  return null;
}

/** CAP_KG_DAY_<OPERATION>, else CAP_KG_DAY_<process of the plan> (CUTTING / PUNCHING …); null when not set. */
function settingKg(s: Record<string, string>, op: Operation): number | null {
  const own = Number(s[`CAP_KG_DAY_${op}`]);
  if (Number.isFinite(own) && own > 0) return own;
  const p = processOfOperation(op);
  if (!p) return null;
  const v = numSetting(s, `CAP_KG_DAY_${p}`);
  return v > 0 ? v : null;
}

export interface MachineDayPlan extends MachineDayResult {
  today: string;
  stageLagDays: number;
  /** Machines left out: not working, or no capacity anywhere. */
  skipped: { code: string; name: string; reason: string }[];
  draftBoms: string[];
  /** Sections with open work and the stages (machine types) they still need (Orders on machines: section -> machine). */
  openSections: { sectionKey: string; ops: Operation[]; pcs: number }[];
}

export async function machineDayPlan(): Promise<MachineDayPlan> {
  const [s, plan] = await Promise.all([execSettings(), getPlanSettings()]);
  const today = istToday();
  const days = nextWorkDays(today, Math.max(1, Math.round(numSetting(s, 'MACHINE_PLAN_DAYS'))), plan.workDaysPerWeek);
  const stageLagDays = Math.max(0, Math.round(numSetting(s, 'PLAN_STAGE_LAG_DAYS')));

  // ---- open demand per order + mark
  // Open orders only (not cancelled / closed / dispatched / billed – same list as the master plan).
  const open = (await openOrders()).map((o) => o.id);
  const orders = await prisma.order.findMany({
    where: { id: { in: open }, cancelStatus: null },
    select: { id: true, poNumber: true, client: true, project: true, endClient: true, scheme: true, poDate: true, state: true, deliveryDue: true, docket: { select: { partyName: true, state: true, deliveryState: true } } },
  });
  const uploads = await prisma.$queryRaw<{ orderId: number; id: number; status: string }[]>(sql`SELECT DISTINCT ON (order_id) order_id AS "orderId", id, status FROM bom_uploads ORDER BY order_id, id DESC`);
  const upBy = new Map(uploads.map((u) => [u.orderId, u]));
  const draftBoms: string[] = [];
  const live = orders.filter((o) => {
    const u = upBy.get(o.id);
    if (u && u.status !== 'CORRECT') draftBoms.push(o.poNumber);
    return u?.status === 'CORRECT';
  });
  const ids = live.map((o) => o.id);
  const empty: MachineDayPlan = { today, stageLagDays, days, machines: [], noCapacity: [], noWeight: [], totals: { items: 0, openKg: 0 }, skipped: [], draftBoms, openSections: [] };
  const machineRows = await prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] });
  if (!ids.length) return empty;

  const orderOf = new Map(live.map((o) => [upBy.get(o.id)!.id, o]));
  const [pieces, made, cardRoutes, overrides, regRoutes, routings, prio, markPrio] = await Promise.all([
    prisma.bomPiece.findMany({
      where: { uploadId: { in: live.map((o) => upBy.get(o.id)!.id) }, lengthMm: { gt: 0 }, scopeRemoved: false, clientSupply: false },
      select: { uploadId: true, markNo: true, sectionKey: true, lengthMm: true, totalQty: true, kgPerM: true, unitWtKg: true, raw: true },
    }),
    prisma.$queryRaw<{ orderId: number; mark: string; op: string; pieces: number }[]>(sql`SELECT order_id AS "orderId", upper(btrim(mark_no)) AS mark, operation AS op, coalesce(sum(pieces), 0)::int AS pieces
      FROM production_entries WHERE order_id IN (${Prisma.join(ids)}) GROUP BY 1, 2, 3`),
    prisma.$queryRaw<{ orderId: number; mark: string; route: unknown }[]>(sql`SELECT DISTINCT ON (order_id, upper(btrim(mark_no))) order_id AS "orderId", upper(btrim(mark_no)) AS mark, process_route AS route
      FROM production_card_line WHERE order_id IN (${Prisma.join(ids)}) ORDER BY order_id, upper(btrim(mark_no)), card_line_id DESC`).catch(() => []),
    prisma.markRouteOverride.findMany({ where: { orderId: { in: ids } } }).catch(() => []),
    prisma.registerLine.findMany({ where: { orderId: { in: ids }, duplicateOfId: null }, select: { orderId: true, markNo: true, route: true } }).catch(() => []),
    prisma.pieceRouting.findMany({ where: { orderId: { in: ids } } }).catch(() => []),
    orderPriorities(ids),
    // Mark priority per stage (backlog 3.9): P1 marks take the machines first.
    markPriorityMap(ids),
  ]);
  const madeBy = new Map<string, number>();
  for (const m of made) madeBy.set(`${m.orderId}|${m.mark}|${m.op}`, (madeBy.get(`${m.orderId}|${m.mark}|${m.op}`) ?? 0) + m.pieces);
  // Rule 235 extended (Puja 11-12-2026, OZ26826-003): pieces supplied (order_mark_supply SUPPLIED, dispatch packing lists,
  // supplied_trace; pro rata to the dispatched / Tally kg when no mark-wise record) have passed every stage – a stage's
  // done = the higher of its entries and the supplied pieces. SHORT_SUPPLY marks stay open; no supply = as before.
  const suppliedBy = suppliedOfMarks(await madeByOrderMark(prisma, ids));
  const cardBy = new Map(cardRoutes.map((c) => [`${c.orderId}|${c.mark}`, Array.isArray(c.route) ? (c.route as { op?: string; perPiece?: number }[]) : []]));
  const overBy = new Map(overrides.map((r) => [`${r.orderId}|${upper(r.markNo)}`, r.route]));
  const regBy = new Map<string, string[]>();
  for (const r of regRoutes) if (r.orderId && r.markNo && r.route.length) regBy.set(`${r.orderId}|${upper(r.markNo)}`, r.route);
  const routingBy = new Map(routings.map((r) => [`${r.orderId}|${upper(r.markNo)}`, r]));

  // Per order + mark: pieces and kg (BOM lines of one mark added up).
  const marks = new Map<string, { orderId: number; markNo: string; sectionKey: string | null; qty: number; kg: number }>();
  for (const p of pieces) {
    if (!p.markNo?.trim() || isNotFabricated(p.raw)) continue;
    const o = orderOf.get(p.uploadId);
    if (!o) continue;
    const qty = Math.floor(num(p.totalQty) ?? 0);
    if (qty <= 0) continue;
    const unit = num(p.unitWtKg) ?? (num(p.kgPerM) !== null ? ((p.lengthMm ?? 0) * num(p.kgPerM)!) / 1000 : 0);
    const k = `${o.id}|${upper(p.markNo)}`;
    const m = marks.get(k) ?? { orderId: o.id, markNo: p.markNo.trim(), sectionKey: p.sectionKey, qty: 0, kg: 0 };
    m.qty += qty;
    m.kg += qty * unit;
    if (!m.sectionKey && p.sectionKey) m.sectionKey = p.sectionKey;
    marks.set(k, m);
  }

  const items: DayItem[] = [];
  const secBy = new Map<string, { sectionKey: string; ops: Set<Operation>; pcs: number }>();
  const liveBy = new Map(live.map((o) => [o.id, o]));
  for (const [k, m] of marks) {
    const o = liveBy.get(m.orderId)!;
    const card = cardBy.get(k) ?? [];
    const cardOps = card.map((x) => String(x.op ?? '').toUpperCase()).filter(isOperation);
    const cutOp = cutStep(m.sectionKey ?? '').op;
    const edited = overBy.get(k);
    const route = edited?.length
      ? plannedRoute({ cutOp, edited }).ops
      : cardOps.length
        ? orderRoute(cardOps, (cardOps.find((x) => CUT_STAGES.includes(x)) as Operation | undefined) ?? cutOp)
        : plannedRoute({ cutOp, registerOps: routeFromRegister(regBy.get(k) ?? []) }).ops;
    const rt = routingBy.get(k);
    const perPiece = (op: Operation) => {
      const c = card.find((x) => String(x.op ?? '').toUpperCase() === op)?.perPiece;
      if (c && c > 0) return c;
      if (!rt) return 1;
      const v = op === 'PUNCHING' || op === 'DRILLING' ? rt.holes : op === 'NOTCHING' ? rt.notches : op === 'BENDING' ? rt.bends : op === 'WELDING' ? rt.welds : op === 'THREADING' ? rt.threads : 1;
      return v > 0 ? v : 1;
    };
    // Pieces made per stage; cutting counts both cut operations (a mark may be cut on either).
    const doneAt = (op: Operation) => (CUT_STAGES.includes(op) ? CUT_STAGES.reduce((t, c) => t + (madeBy.get(`${k}|${c}`) ?? 0), 0) : (madeBy.get(`${k}|${op}`) ?? 0));
    const stages = stageBalance(route, m.qty, doneAt, suppliedBy.get(k) ?? 0).map((x) => ({ ...x, perPiece: perPiece(x.op), markPriority: markPriorityAt(markPrio, o.id, m.markNo, x.op) }));
    if (!stages.some((x) => x.pending > 0)) continue;
    if (m.sectionKey?.trim()) {
      const sk = upper(m.sectionKey);
      const sec = secBy.get(sk) ?? { sectionKey: sk, ops: new Set<Operation>(), pcs: 0 };
      for (const x of stages) if (x.pending > 0) sec.ops.add(x.op);
      sec.pcs += Math.max(...stages.map((x) => x.pending));
      secBy.set(sk, sec);
    }
    const state = o.state ?? o.docket?.deliveryState ?? o.docket?.state ?? null;
    items.push({
      orderId: o.id,
      po: o.poNumber,
      client: clientLabel({ client: o.client || o.docket?.partyName, state, project: o.project, endClient: o.endClient, scheme: o.scheme, poDate: o.poDate }) || null,
      markNo: m.markNo,
      priority: prio.get(o.id)?.rank ?? 2,
      markPriority: markPriorityAt(markPrio, o.id, m.markNo),
      due: o.deliveryDue ? o.deliveryDue.toISOString().slice(0, 10) : null,
      unitKg: m.qty > 0 && m.kg > 0 ? m.kg / m.qty : null,
      stages,
    });
  }

  // ---- machines and their capacity per working day
  const skipped: MachineDayPlan['skipped'] = [];
  const machines: DayMachine[] = [];
  for (const m of machineRows) {
    const ops = [...new Set([m.operation, ...m.processes].map(opOf).filter((x): x is Operation => !!x && x !== 'OTHER'))];
    if (!ops.length) continue;
    if (/not\s*working/i.test(m.machineStatus ?? '')) {
      skipped.push({ code: m.code, name: m.name, reason: `Not working${m.statusReason ? ` – ${m.statusReason}` : ''}` });
      continue;
    }
    const cap = machineDayCapacity(
      { operation: m.operation, units: m.units, ratePerHour: m.ratePerHour.toNumber(), rateUnit: m.rateUnit, shiftsPerDay: m.shiftsPerDay, hoursPerShift: m.hoursPerShift.toNumber(), utilisationPct: m.utilisationPct.toNumber(), capacityQty: num(m.capacityQty), capacityUnit: m.capacityUnit },
      settingKg(s, ops[0]),
    );
    if (!cap) {
      skipped.push({ code: m.code, name: m.name, reason: 'No capacity in the machine master or Execution settings' });
      continue;
    }
    machines.push({ id: m.id, code: m.code, name: m.name, ops, cap });
  }
  // Operations with demand and no working machine: one row from Execution settings (CAP_KG_DAY_*), if set.
  // Outside job work (threading, drilling without a machine) is not a shop machine: listed, not assessed.
  const covered = new Set(machines.flatMap((m) => m.ops));
  const wanted = new Set(items.flatMap((it) => it.stages.filter((x) => x.pending > 0).map((x) => x.op)));
  let vid = -1;
  const virtualBy = new Map<string, DayMachine>();
  for (const op of wanted) {
    if (covered.has(op) || OUTSIDE_OK_OPS.includes(op)) continue;
    const kg = settingKg(s, op);
    if (!kg) continue;
    const group = processOfOperation(op) ?? op;
    const v = virtualBy.get(group);
    if (v) v.ops.push(op);
    else virtualBy.set(group, { id: vid--, code: `SET-${group}`, name: `${group.charAt(0)}${group.slice(1).toLowerCase()} (no machine – Execution settings)`, ops: [op], cap: { basis: 'KG', perDay: kg, unit: 'kg', source: 'SETTING', why: `Execution settings CAP_KG_DAY_${group} (no working machine in the master)` } });
  }
  machines.push(...virtualBy.values());

  const res = machineDays({ days, machines, items, stageLagDays });
  const openSections = [...secBy.values()].map((x) => ({ sectionKey: x.sectionKey, ops: [...x.ops], pcs: x.pcs })).sort((a, b) => a.sectionKey.localeCompare(b.sectionKey));
  return { ...res, today, stageLagDays, skipped, draftBoms, openSections };
}
