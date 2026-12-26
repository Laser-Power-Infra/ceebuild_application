// Daily Plan -> production card -> entry, the gaps of M14 (Puja build guide 01-12-2026): process route
// beyond cutting (stage order, per-mark route edit, ready pieces per stage, stage-wise done / balance
// per mark), order priority (High / Normal / Low from the due date and the forecast slip), the
// production-card QR link and the "stock missing" list. Pure functions, tests in tests/prodStages.test.ts.

import { isOperation, OPERATION_LABELS, type Operation } from './machines';
import type { RiskStatus } from '../cockpit/forecast';

// ------------------------------------------------------------------ route / stages

/**
 * Shop-floor stage order (Puja): cutting -> punching / drilling -> notching -> bending -> welding ->
 * threading (outside job work, G.M. Dalui) -> marking (numbering / stamping). Galvanising out and
 * later stages are tracked by mark in the galvanising / dispatch modules, not on machines.
 */
// Marking before bending (Puja 15-12-2026: "phele marking ka hoga then bending ka hoga" – the flat / straight piece is
// stamped, then bent / welded).
// Puja 25-12-2026 stage order: cutting → punching / drilling → marking → notching → annealing (in-house) → bending → welding → threading.
export const STAGE_ORDER: readonly Operation[] = ['CROPPING', 'SHEARING', 'PUNCHING', 'DRILLING', 'NUMBERING', 'NOTCHING', 'ANNEALING', 'BENDING', 'WELDING', 'THREADING', 'OTHER'];
export const CUT_STAGES: readonly string[] = ['CROPPING', 'SHEARING'];

/** Stage label on cards / entry (one name per stage: NUMBERING = "Marking / numbering", from OPERATION_LABELS). */
export const stageLabel = (op: string) => (isOperation(op) ? OPERATION_LABELS[op] : op);

/**
 * Marking / numbering (hard stamping of the mark no.) is on the route of EVERY mark, before bending / welding (Puja 15-12-2026: "marking
 * me data kyu nahi aa raha – future me aisa na ho"): from marking onwards pieces are tracked by mark no. (galvanising,
 * inspection, packing, dispatch), so no route may end without it – also a cutting-only route. Old card lines get it
 * through Maintenance job MARKING_ROUTE_1512.
 */
export const MARK_OP: Operation = 'NUMBERING';

/** Route in stage order, each operation once, exactly one cutting stage first (the given cut op), marking always on it. */
export function orderRoute(ops: readonly string[], cutOp: Operation): Operation[] {
  const set = new Set<Operation>([MARK_OP]);
  for (const o of ops) if (isOperation(o) && !CUT_STAGES.includes(o) && o !== 'OTHER') set.add(o);
  return [cutOp, ...STAGE_ORDER.filter((o) => set.has(o))];
}

/** Parse a route edit (list of operation codes); cutting is always kept first. Throws on unknown codes. */
export function parseRouteEdit(input: unknown, cutOp: Operation): Operation[] {
  const list = Array.isArray(input) ? input : String(input ?? '').split(/[,>\s]+/);
  const ops = list.map((x) => String(x).trim().toUpperCase()).filter(Boolean);
  const bad = ops.filter((o) => !isOperation(o) || o === 'OTHER');
  if (bad.length) throw new Error(`Unknown stage: ${bad.join(', ')}`);
  return orderRoute(ops, cutOp);
}

/**
 * Pieces of a card line ready for a stage: cutting = planned - made; a later stage = made at the
 * previous stage (or cleared back from outside job work) - made here. Never negative.
 */
export function readyQty(a: { planned: number; made: number; isFirst: boolean; prevMade: number | null; outsideCleared?: number | null }): number {
  if (a.isFirst) return Math.max(0, a.planned - a.made);
  const prev = a.outsideCleared !== undefined && a.outsideCleared !== null ? Math.min(a.prevMade ?? 0, a.outsideCleared) : (a.prevMade ?? 0);
  return Math.max(0, Math.min(prev, a.planned) - a.made);
}

/**
 * Pieces of a mark booked without a card line ("Other / Manual" entry mapped to the BOM mark) as one more markStages
 * input on the mark's route: a cut entry (cropping or shearing, as typed) counts at the route's cutting stage, other
 * operations at the same stage when it is on the route; operations not on the route are left out (Puja 09-12-2026).
 */
export function offCardStageInput(route: readonly string[], made: Record<string, number>): { route: string[]; made: Record<string, number> } {
  const cutOp = route.find((o) => CUT_STAGES.includes(o)) ?? null;
  const out: Record<string, number> = {};
  for (const [op, n] of Object.entries(made)) {
    const at = CUT_STAGES.includes(op) ? cutOp : route.includes(op) ? op : null;
    if (at && n > 0) out[at] = (out[at] ?? 0) + n;
  }
  return { route: [...route], made: out };
}

/**
 * Pieces cut outside a card (old stock / manual) waiting at stage group `here` (16-12-2026, Satya: "cutting entry done,
 * next operation entry not possible"). `all` = pieces booked on the order + mark per stage group, `onCard` = the share
 * of them booked on card lines. Card pieces are taken off at EVERY stage: before, the 92 B2 pieces marked on a card
 * were counted as the marking of the 39 old-stock pieces, so those never came up at the next stage.
 */
export function waitingOffCard(all: readonly number[], onCard: readonly number[], prev: number, here: number): { cut: number; doneHere: number; waiting: number } {
  const off = (g: number) => Math.max(0, (all[g] ?? 0) - (onCard[g] ?? 0));
  const cut = off(0);
  const from = prev === 0 ? cut : Math.min(cut, off(prev));
  return { cut, doneHere: off(here), waiting: Math.max(0, from - off(here)) };
}

/**
 * Pieces finished in-house (ready for galvanising OUT): each card line counts the pieces done at the last stage of ITS
 * OWN route (16-12-2026, WO-29: M1 / M2 / B2 / B3 were finished on their cards, but an older draft card of the same
 * marks still carried welding, so they never came up for galvanising). An edited route of the mark (`edited`) decides
 * for every line. Never more than the pieces cut.
 */
export function finishedPieces(lines: { route: string[]; made: Record<string, number>; outsideCleared?: number | null }[], edited: readonly string[] | null = null): number {
  let done = 0;
  let cut = 0;
  for (const l of lines) {
    for (const op of CUT_STAGES) cut += l.made[op] ?? 0;
    if (l.outsideCleared !== undefined && l.outsideCleared !== null) {
      done += l.outsideCleared;
      continue;
    }
    const route = edited?.length ? edited : l.route;
    const last = [...STAGE_ORDER].reverse().find((o) => route.includes(o) && o !== 'THREADING');
    if (last) done += l.made[last] ?? (CUT_STAGES.includes(last) ? CUT_STAGES.reduce((t, o) => t + (l.made[o] ?? 0), 0) : 0);
  }
  return cut > 0 ? Math.min(cut, done) : done;
}

export interface StageCell {
  op: string;
  label: string;
  doneNos: number;
  doneKg: number | null;
  balanceNos: number;
  balanceKg: number | null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Stage-wise done / balance of one mark against its BOM quantity, over all its card lines.
 * `lines` = each card line's route and pieces made per stage; stages = union in stage order.
 * Outside threading shows as a stage ("Threading (outside)") with the pieces cleared back.
 */
export function markStages(required: number, unitWtKg: number | null, lines: { route: string[]; made: Record<string, number>; outsideCleared?: number | null }[]): StageCell[] {
  const ops = new Set<string>();
  for (const l of lines) for (const o of l.route) ops.add(o);
  const hasOutside = lines.some((l) => l.outsideCleared !== undefined && l.outsideCleared !== null);
  const order = [...STAGE_ORDER.filter((o) => ops.has(o) && o !== 'THREADING'), ...(hasOutside || ops.has('THREADING') ? ['THREADING'] : [])];
  const kg = (n: number) => (unitWtKg === null ? null : r3(n * unitWtKg));
  return order.map((op) => {
    let done = 0;
    for (const l of lines) done += op === 'THREADING' && l.outsideCleared !== undefined && l.outsideCleared !== null ? l.outsideCleared : (l.made[op] ?? 0);
    const bal = Math.max(0, required - done);
    return { op, label: op === 'THREADING' && hasOutside ? 'Threading (outside)' : stageLabel(op), doneNos: done, doneKg: kg(done), balanceNos: bal, balanceKg: kg(bal) };
  });
}

// ------------------------------------------------------------------ priority

export const PRIORITIES = ['HIGH', 'NORMAL', 'LOW'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const isPriority = (v: unknown): v is Priority => typeof v === 'string' && (PRIORITIES as readonly string[]).includes(v);
/** Rank used by the plan (1 = first). */
export const priorityRank = (p: Priority) => PRIORITIES.indexOf(p) + 1;
export const PRIORITY_LABEL: Record<Priority, string> = { HIGH: 'High', NORMAL: 'Normal', LOW: 'Low' };

export interface PriorityBasis {
  /** Delivery due (yyyy-mm-dd) or null. */
  due: string | null;
  /** Home-cockpit forecast of the order (worst lot), null when not forecast. */
  forecast: { status: RiskStatus; slipDays: number | null; forecastDate: string } | null;
}

/**
 * Default priority of an order (Puja): forecast late or within the amber days of the due date
 * (cockpit red / amber) = High; forecast on time with more than `lowSlackDays` days to spare = Low;
 * otherwise (incl. no due date) Normal. `lowSlackDays` comes from cockpit_settings.
 */
export function defaultPriority(b: PriorityBasis, lowSlackDays: number): { priority: Priority; why: string } {
  const f = b.forecast;
  if (f && (f.status === 'red' || f.status === 'amber')) {
    return { priority: 'HIGH', why: f.status === 'red' ? `forecast ${f.forecastDate} is ${f.slipDays} day(s) after due ${b.due}` : `forecast ${f.forecastDate} within the amber days of due ${b.due}` };
  }
  if (!b.due) return { priority: 'NORMAL', why: 'no delivery due date' };
  if (f && f.slipDays !== null && -f.slipDays > lowSlackDays) return { priority: 'LOW', why: `forecast ${f.forecastDate}, ${-f.slipDays} days before due ${b.due}` };
  return { priority: 'NORMAL', why: f ? `forecast ${f.forecastDate}, due ${b.due}` : `due ${b.due} (not forecast)` };
}

/** Worst (highest) priority of several (e.g. the DI lots of one order). */
export const topPriority = (ps: Priority[]): Priority => (ps.length ? ps.reduce((a, b) => (priorityRank(b) < priorityRank(a) ? b : a)) : 'NORMAL');

// ------------------------------------------------------------------ stock missing

export interface StockSection {
  sectionKey: string;
  label: string;
  openPieces: number;
  openKg: number | null;
  orders: string[];
  bars: { available: number; nos: number }[];
}

/**
 * Sections with open BOM balance and no bar to plan from: nothing in store / accepted lots
 * ("no stock"), or every bar already on open plans ("all on plans").
 */
export function stockMissing(sections: StockSection[]): { sectionKey: string; label: string; openPieces: number; openKg: number | null; orders: string[]; reason: 'NO_STOCK' | 'ALL_ON_PLANS' }[] {
  return sections
    .filter((s) => s.openPieces > 0 && !s.bars.some((b) => b.available > 0))
    .map((s) => ({ sectionKey: s.sectionKey, label: s.label, openPieces: s.openPieces, openKg: s.openKg, orders: s.orders, reason: s.bars.some((b) => b.nos > 0) ? ('ALL_ON_PLANS' as const) : ('NO_STOCK' as const) }))
    .sort((a, b) => (b.openKg ?? 0) - (a.openKg ?? 0) || a.label.localeCompare(b.label));
}

// ------------------------------------------------------------------ QR link

/** Production Entry link of a card line (QR on the card), pre-filled on the phone. */
export function entryUrl(base: string, q: { line?: number | null; card?: string | null }): string {
  const b = base.replace(/\/+$/, '');
  const p = new URLSearchParams();
  if (q.card) p.set('card', q.card);
  if (q.line) p.set('line', String(q.line));
  return `${b}/production/daily?${p.toString()}`;
}

/**
 * Planned route of a mark that is not on a production card yet (orders in hand / unexecuted stage tonnage, user
 * 05-12-2026): same precedence as card generation – edited route > drawing steps > register PROCESS ROUTE > cutting
 * only – in stage order with exactly one cutting stage first.
 */
export function plannedRoute(m: { cutOp: Operation; edited?: readonly string[] | null; drawingOps?: readonly string[] | null; registerOps?: readonly string[] | null; annealOnRecord?: boolean; annealBeforeBending?: boolean }): { ops: Operation[]; source: 'EDITED' | 'DRAWING' | 'REGISTER' | 'CUT_ONLY' } {
  // Puja 26-12-2026 ("cutting plan me annealing ka plan missing … planning me to jana hoga"): annealing is done in-house
  // before bending – a route with bending gets annealing (annealBeforeBending, default on); annealing on
  // record (register "ANIL", done for the mark before) is added to a drawing route too, as drawings never show it.
  const onRecord = (m.registerOps ?? []).includes('ANNEALING') || !!m.annealOnRecord;
  const withAnneal = (ops: readonly string[]) => (onRecord || (ops.includes('BENDING') && m.annealBeforeBending !== false) ? [...ops, 'ANNEALING'] : [...ops]);
  const cutOf = (ops: readonly string[]) => (ops.find((o) => CUT_STAGES.includes(o)) as Operation | undefined) ?? m.cutOp;
  if (m.edited?.length) return { ops: orderRoute(m.edited.includes('ANNEALING') ? m.edited : withAnneal(m.edited), cutOf(m.edited)), source: 'EDITED' };
  if (m.drawingOps?.length) return { ops: orderRoute(withAnneal(m.drawingOps), cutOf(m.drawingOps)), source: 'DRAWING' };
  if (m.registerOps?.length) return { ops: orderRoute(withAnneal(m.registerOps), m.cutOp), source: 'REGISTER' };
  // No route on record: cutting, then marking (every mark is stamped) – the source stays CUT_ONLY ("route not on record").
  return { ops: orderRoute([], m.cutOp), source: 'CUT_ONLY' };
}

export type CardLineMarkAction = 'ADD' | 'HAS' | 'CLOSED';

/**
 * A draft / released card line without marking (MARKING_ROUTE_1512): ADD = NUMBERING goes at the end of its route
 * (labels kept); HAS = already there; CLOSED = line / card closed – left unless `reopen` (cut pieces still to be
 * stamped: the line opens again with marking, the stages already entered stay done). Pure.
 */
export function cardLineMarking(l: { route: readonly { op: string; label?: string | null }[]; closed: boolean; reopen?: boolean }): { action: CardLineMarkAction; route: { op: string; label: string }[]; reopen: boolean } {
  const cur = l.route.map((r) => ({ op: r.op, label: r.label ?? stageLabel(r.op) }));
  if (cur.some((r) => r.op === MARK_OP)) return { action: 'HAS', route: cur, reopen: false };
  if (l.closed && !l.reopen) return { action: 'CLOSED', route: cur, reopen: false };
  // Marking goes in stage order (before bending / welding, 15-12-2026), the other stages keep their labels.
  const cutOp = (cur.find((r) => CUT_STAGES.includes(r.op))?.op ?? 'CROPPING') as Operation;
  const labels = new Map(cur.map((r) => [r.op, r.label]));
  const route = orderRoute(cur.map((r) => r.op), cutOp).map((op) => ({ op, label: labels.get(op) ?? stageLabel(op) }));
  return { action: 'ADD', route, reopen: l.closed };
}
