// Machine plan – next 5 days (Puja 06-12-2026: "plan phle machine wise bnega daily basis capacity assessment krengee
// for 5 days"). Pure assessment, nothing is saved; production cards stay from the daily plan.
//
// - Capacity per machine per working day: kg/day from the machine master capacity (capacity_qty / capacity_unit in kg
//   per hour / shift / day) × units × utilisation; else pieces (rate unit) per day = rate/h × hours × shifts × units ×
//   utilisation; else exec_settings CAP_KG_DAY_<OPERATION> (machineDayCapacity). Never a constant.
// - Load: open pieces of each mark per stage of its route (stage order), orders in production priority. Each working
//   day D+1 … D+n fills every machine up to its capacity; what does not fit waits for the next day. A stage only takes
//   pieces the previous stage has finished, `stageLagDays` working days later (pieces already made at the previous
//   stage are ready on D+1). Whatever is still open after the last day = "after 5 days".
// Tests: tests/machineDays.test.ts.

import { OPERATION_LABELS, isOperation, type Operation } from './machines';
import { compareMarkPriority } from './markPriority';
import { comparePriorityKey } from './stagePriority';

export type CapBasis = 'KG' | 'PCS';

export interface MachineCapInput {
  operation: string;
  units: number;
  ratePerHour: number;
  rateUnit: string | null;
  shiftsPerDay: number;
  hoursPerShift: number;
  utilisationPct: number;
  capacityQty: number | null;
  capacityUnit: string | null;
}

export interface DayCapacity {
  basis: CapBasis;
  perDay: number;
  /** kg, or the rate unit (cuts / holes / bends / pieces …). */
  unit: string;
  source: 'MACHINE_KG' | 'MACHINE_RATE' | 'SETTING';
  /** How the figure was made, for the screen. */
  why: string;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** The next `n` working days after `today` (day 1 = tomorrow; Sunday off, Saturday off too at ≤ 5 days a week). */
export function nextWorkDays(today: string, n: number, workDaysPerWeek: number): string[] {
  const out: string[] = [];
  let ms = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  while (out.length < n) {
    ms += 86_400_000;
    const dow = new Date(ms).getUTCDay();
    if (dow === 0 || (workDaysPerWeek <= 5 && dow === 6)) continue;
    out.push(new Date(ms).toISOString().slice(0, 10));
  }
  return out;
}

/** Capacity of one machine (all its identical units) per working day; null when nothing is set. */
export function machineDayCapacity(m: MachineCapInput, settingKgDay: number | null): DayCapacity | null {
  const units = Math.max(1, m.units || 1);
  const util = (m.utilisationPct > 0 ? m.utilisationPct : 100) / 100;
  const q = m.capacityQty ?? 0;
  const cu = (m.capacityUnit ?? '').toUpperCase();
  if (q > 0 && cu.includes('KG')) {
    const perDay = cu.includes('HOUR') || cu.includes('/HR') || cu.includes('HR') ? q * m.hoursPerShift * m.shiftsPerDay : cu.includes('SHIFT') ? q * m.shiftsPerDay : q;
    const v = perDay * units * util;
    if (v > 0) return { basis: 'KG', perDay: v, unit: 'kg', source: 'MACHINE_KG', why: `${q} ${m.capacityUnit} × ${units} unit(s) × ${Math.round(util * 100)}% (machine master)` };
  }
  if (m.ratePerHour > 0 && m.hoursPerShift > 0 && m.shiftsPerDay > 0) {
    const v = m.ratePerHour * m.hoursPerShift * m.shiftsPerDay * units * util;
    const unit = m.rateUnit?.trim() || 'pcs';
    return { basis: 'PCS', perDay: v, unit, source: 'MACHINE_RATE', why: `${m.ratePerHour} ${unit}/h × ${m.hoursPerShift} h × ${m.shiftsPerDay} shift(s) × ${units} unit(s) × ${Math.round(util * 100)}% (machine master)` };
  }
  if (settingKgDay !== null && settingKgDay > 0) return { basis: 'KG', perDay: settingKgDay, unit: 'kg', source: 'SETTING', why: 'Execution settings CAP_KG_DAY (no capacity in the machine master)' };
  return null;
}

export interface DayMachine {
  id: number;
  code: string;
  name: string;
  /** Operations this machine does (its operation + processes). */
  ops: Operation[];
  cap: DayCapacity;
}

export interface DayStage {
  op: Operation;
  /** Pieces still to make at this stage. */
  pending: number;
  /** Of those, pieces already made at the previous stage (ready on day 1); the first stage = all pending. */
  ready: number;
  /** Rate units per piece (holes, bends …) for machines rated per unit; cuts / pieces = 1. */
  perPiece: number;
  /** Mark priority at this stage (mark_stage_priority, 1 = highest), null / absent = none: takes the machine first each day. */
  markPriority?: number | null;
}

/**
 * Pending / ready pieces of a mark per stage of its route: done at a stage = the higher of its production entries
 * (`entries`) and the pieces supplied (rule 235 extended, Puja 11-12-2026 – order_mark_supply SUPPLIED / dispatch packing
 * lists / supplied_trace; SHORT_SUPPLY never supplied), never above the BOM qty. `supplied` 0 = entries only (as before).
 */
export function stageBalance(route: Operation[], qty: number, entries: (op: Operation) => number, supplied = 0): { op: Operation; pending: number; ready: number }[] {
  const done = (op: Operation) => Math.min(qty, supplied > 0 ? Math.max(supplied, entries(op)) : entries(op));
  return route.map((op, i) => {
    const d = done(op);
    const pending = Math.max(0, qty - d);
    const prevDone = i === 0 ? qty : done(route[i - 1]);
    return { op, pending, ready: i === 0 ? pending : Math.max(0, Math.min(pending, prevDone - d)) };
  });
}

export interface DayItem {
  orderId: number;
  po: string;
  client: string | null;
  markNo: string;
  /** Production priority rank: 1 High, 2 Normal, 3 Low. */
  priority: number;
  /** Mark priority for all stages (1 = highest), null / absent = none: before the order priority. */
  markPriority?: number | null;
  due: string | null;
  unitKg: number | null;
  /** Stages in route order. */
  stages: DayStage[];
}

export interface CellOrder {
  orderId: number;
  po: string;
  client: string | null;
  marks: string[];
  /** Mark priority at this machine's stage per mark ("P1" badge, backlog 3.9); marks without one are not listed. */
  prio?: Record<string, number>;
  kg: number;
  pcs: number;
}

export interface DayCell {
  /** Work planned on the day in the machine's basis (≤ capacity). */
  load: number;
  /** Work that was ready on the day but did not fit (rolls to the next day), in the machine's basis. */
  waiting: number;
  cap: number;
  /** (load + waiting) ÷ capacity in %; null without capacity. */
  pct: number | null;
  kg: number;
  pcs: number;
  orders: CellOrder[];
}

export interface MachineDayRow {
  id: number;
  code: string;
  name: string;
  ops: Operation[];
  opLabel: string;
  basis: CapBasis;
  unit: string;
  capPerDay: number;
  source: DayCapacity['source'];
  why: string;
  cells: DayCell[];
  /** Open after the last day (share of the operation's open work by capacity). */
  after: { load: number; kg: number; pcs: number; days: number | null; orders: CellOrder[] };
}

export interface MachineDayResult {
  days: string[];
  machines: MachineDayRow[];
  /** Stages with no machine and no capacity setting: not assessed (passed through). */
  noCapacity: { op: Operation; label: string; pcs: number; kg: number; orders: number }[];
  /** Marks without a unit weight that a kg-rated machine could not load. */
  noWeight: { po: string; markNo: string; op: Operation }[];
  totals: { items: number; openKg: number };
}

interface Acc {
  load: number;
  waiting: number;
  kg: number;
  pcs: number;
  orders: Map<number, CellOrder>;
}
const acc = (): Acc => ({ load: 0, waiting: 0, kg: 0, pcs: 0, orders: new Map() });

function addOrder(a: Acc, it: DayItem, pcs: number, markPriority?: number | null) {
  const kg = pcs * (it.unitKg ?? 0);
  const o = a.orders.get(it.orderId) ?? { orderId: it.orderId, po: it.po, client: it.client, marks: [], kg: 0, pcs: 0 };
  if (!o.marks.includes(it.markNo)) o.marks.push(it.markNo);
  if (markPriority) o.prio = { ...o.prio, [it.markNo]: Math.min(o.prio?.[it.markNo] ?? Infinity, markPriority) };
  o.kg += kg;
  o.pcs += pcs;
  a.orders.set(it.orderId, o);
}

const outOrders = (a: Acc): CellOrder[] =>
  [...a.orders.values()].map((o) => ({ ...o, kg: Math.round(o.kg), pcs: Math.round(o.pcs) })).filter((o) => o.pcs > 0 || o.kg > 0).sort((x, y) => bestPrio(x) - bestPrio(y) || y.kg - x.kg || y.pcs - x.pcs);

/** Best mark priority of a cell order (orders with P1 marks listed first), Infinity = none. */
const bestPrio = (o: CellOrder) => Math.min(Infinity, ...Object.values(o.prio ?? {}));

/** Items in plan order: mark priority (P1 first), order priority (High first), due date, PO, mark. */
export function sortItems(items: DayItem[]): DayItem[] {
  return [...items].sort((a, b) => comparePriorityKey({ markPriority: a.markPriority ?? null, orderRank: a.priority, due: a.due }, { markPriority: b.markPriority ?? null, orderRank: b.priority, due: b.due }) || a.po.localeCompare(b.po) || a.markNo.localeCompare(b.markNo));
}

const EPS = 1e-9;

export function machineDays(input: { days: string[]; machines: DayMachine[]; items: DayItem[]; stageLagDays: number }): MachineDayResult {
  const { days, machines } = input;
  const lag = Math.max(0, Math.floor(input.stageLagDays));
  const n = days.length;
  const byOp = new Map<Operation, DayMachine[]>();
  for (const m of machines) for (const op of m.ops) if (m.cap.perDay > 0) byOp.set(op, [...(byOp.get(op) ?? []), m]);
  const cells = new Map<number, Acc[]>(machines.map((m) => [m.id, Array.from({ length: n }, acc)]));
  const after = new Map<number, Acc>(machines.map((m) => [m.id, acc()]));
  const noCap = new Map<Operation, { pcs: number; kg: number; orders: Set<number> }>();
  const noWeight: MachineDayResult['noWeight'] = [];

  // Work need of one piece on a machine, in the machine's basis (null = cannot be measured).
  const need = (m: DayMachine, it: DayItem, st: DayStage): number | null => (m.cap.basis === 'KG' ? (it.unitKg && it.unitKg > 0 ? it.unitKg : null) : Math.max(1, st.perPiece || 1));

  type Run = { it: DayItem; stages: (DayStage & { remaining: number; avail: number; arrivals: number[] })[] };
  const runs: Run[] = [];
  for (const it of sortItems(input.items)) {
    const stages: Run['stages'] = [];
    for (const st of it.stages) {
      if (!(st.pending > 0)) continue;
      const ms = byOp.get(st.op);
      if (!ms?.length) {
        const x = noCap.get(st.op) ?? { pcs: 0, kg: 0, orders: new Set<number>() };
        x.pcs += st.pending;
        x.kg += st.pending * (it.unitKg ?? 0);
        x.orders.add(it.orderId);
        noCap.set(st.op, x);
        continue;
      }
      if (ms.every((m) => need(m, it, st) === null)) {
        noWeight.push({ po: it.po, markNo: it.markNo, op: st.op });
        continue;
      }
      stages.push({ ...st, remaining: st.pending, avail: 0, arrivals: Array.from({ length: n + lag + 1 }, () => 0) });
    }
    if (!stages.length) continue;
    // Ready on day 1: the first open stage takes all its pending; later stages what the previous stage already made.
    stages.forEach((s, i) => (s.avail = i === 0 ? s.remaining : Math.min(s.remaining, Math.max(0, s.ready))));
    runs.push({ it, stages });
  }

  // Each day the machines take stage work in this order: stages with a mark priority first (P1 …, backlog 3.9),
  // then the items in plan order, stages in route order (no mark priority = exactly the plan order).
  const queue = runs
    .flatMap((r, ri) => r.stages.map((s, i) => ({ r, s, i, ri })))
    .sort((a, b) => compareMarkPriority(a.s.markPriority, b.s.markPriority) || a.ri - b.ri || a.i - b.i);
  const free = new Map<number, number>();
  for (let d = 0; d < n; d++) {
    for (const m of machines) free.set(m.id, m.cap.perDay);
    for (const r of runs)
      for (const s of r.stages) {
        s.avail = Math.min(s.remaining, s.avail + s.arrivals[d]);
        s.arrivals[d] = 0;
      }
    for (const { r, s, i } of queue) {
      {
        if (s.avail <= EPS) continue;
        let left = s.avail;
        for (const m of byOp.get(s.op) ?? []) {
          if (left <= EPS) break;
          const per = need(m, r.it, s);
          const f = free.get(m.id) ?? 0;
          if (per === null || f <= EPS) continue;
          const take = Math.min(left, f / per);
          free.set(m.id, f - take * per);
          left -= take;
          const c = cells.get(m.id)![d];
          c.load += take * per;
          c.pcs += take;
          c.kg += take * (r.it.unitKg ?? 0);
          addOrder(c, r.it, take, s.markPriority);
        }
        const made = s.avail - left;
        s.avail = left;
        s.remaining -= made;
        const next = r.stages[i + 1];
        if (next && made > EPS) {
          if (lag === 0) next.avail = Math.min(next.remaining, next.avail + made);
          else if (d + lag < next.arrivals.length) next.arrivals[d + lag] += made;
        }
        // Ready but not done today: shown as waiting on the operation's machines (by capacity share).
        if (left > EPS) shareOut(byOp.get(s.op) ?? [], r.it, s, left, (m, per, pcs) => {
          const c = cells.get(m.id)![d];
          c.waiting += pcs * per;
        });
      }
    }
  }
  // Open after the last day: every stage's remaining pieces, shared over the operation's machines by capacity.
  for (const r of runs)
    for (const s of r.stages) {
      if (s.remaining <= EPS) continue;
      shareOut(byOp.get(s.op) ?? [], r.it, s, s.remaining, (m, per, pcs) => {
        const a = after.get(m.id)!;
        a.load += pcs * per;
        a.pcs += pcs;
        a.kg += pcs * (r.it.unitKg ?? 0);
        addOrder(a, r.it, pcs, s.markPriority);
      });
    }

  function shareOut(ms: DayMachine[], it: DayItem, st: DayStage, pcs: number, put: (m: DayMachine, per: number, pcs: number) => void) {
    const ok = ms.map((m) => ({ m, per: need(m, it, st) })).filter((x): x is { m: DayMachine; per: number } => x.per !== null);
    // Share by pieces per day each machine can make of this mark.
    const rate = ok.map((x) => x.m.cap.perDay / x.per);
    const tot = rate.reduce((a, b) => a + b, 0);
    ok.forEach((x, i) => put(x.m, x.per, tot > 0 ? (pcs * rate[i]) / tot : pcs / ok.length));
  }

  const rows: MachineDayRow[] = machines
    .filter((m) => m.cap.perDay > 0)
    .map((m) => {
      const a = after.get(m.id)!;
      return {
        id: m.id,
        code: m.code,
        name: m.name,
        ops: m.ops,
        opLabel: m.ops.map((o) => (isOperation(o) ? OPERATION_LABELS[o] : o)).join(' / '),
        basis: m.cap.basis,
        unit: m.cap.unit,
        capPerDay: Math.round(m.cap.perDay),
        source: m.cap.source,
        why: m.cap.why,
        cells: cells.get(m.id)!.map((c) => ({
          load: Math.round(c.load),
          waiting: Math.round(c.waiting),
          cap: Math.round(m.cap.perDay),
          pct: m.cap.perDay > 0 ? Math.round(((c.load + c.waiting) / m.cap.perDay) * 100) : null,
          kg: Math.round(c.kg),
          pcs: Math.round(c.pcs),
          orders: outOrders(c),
        })),
        after: { load: Math.round(a.load), kg: Math.round(a.kg), pcs: Math.round(a.pcs), days: m.cap.perDay > 0 ? r1(a.load / m.cap.perDay) : null, orders: outOrders(a) },
      };
    });
  return {
    days,
    machines: rows,
    noCapacity: [...noCap.entries()].map(([op, x]) => ({ op, label: OPERATION_LABELS[op], pcs: Math.round(x.pcs), kg: Math.round(x.kg), orders: x.orders.size })),
    noWeight,
    totals: { items: runs.length, openKg: Math.round(input.items.reduce((s, it) => s + (it.stages[0]?.pending ?? 0) * (it.unitKg ?? 0), 0)) },
  };
}

/** Cell tone: red over 100 %, amber over 85 % (Puja). */
export const cellTone = (pct: number | null): 'red' | 'amber' | 'none' => (pct === null ? 'none' : pct > 100 ? 'red' : pct > 85 ? 'amber' : 'none');
