// Daily Plan -> production card -> entry (Puja's build guide 01-12-2026). Pure functions, unit-tested
// in tests/dailyPlan.test.ts.
//
//  STEP 1  Daily Plan (Admin / Puja every morning): section + bar length + bars. Kg = bars x length x kg/m.
//  STEP 3  Auto mapping: open BOM lines of the section in priority order (priority level, delivery due,
//          oldest planning date; bars reserved for the line first). Pieces are taken from the top of
//          that list and nested first-fit-decreasing into the bars; the left-over of each bar is filled
//          with the next pieces that still fit. Cut pieces of one length go to the BOM lines in
//          priority order. One card per plan line, card lines per mark.
//  STEP 6  Entry: every quantity typed is a new row (corrections are negative rows with a remark).
//          Above planned -> flag to Puja; more than the previous operation -> warning.

import { consumedMm } from './lotMapping';
import type { Operation } from './machines';

/** One open BOM line of the section (demand still to cut). */
export interface OpenLine {
  /** Stable key: BOM piece id. */
  key: string;
  orderId: number;
  poNumber: string;
  markNo: string;
  lengthMm: number;
  /** Pieces still to cut: required - planned on other open cards - made. */
  open: number;
  /** 0 = old stock bar reserved for it, 1 = new bar (received lot) reserved, 2 = no reservation. */
  reservedRank: number;
  /** Planning priority level (1 = highest), null = not set. */
  priority: number | null;
  /** Delivery due date YYYY-MM-DD, null = none. */
  deliveryDue: string | null;
  /** Planning date (planning register / order date) YYYY-MM-DD, null = unknown. */
  planDate: string | null;
  partCode: string | null;
}

const last = (s: string | null) => s ?? '9999-12-31';

/** Priority order: reserved bars first, priority level, delivery due date, oldest planning date, order, key. */
export function sortOpen<T extends OpenLine>(lines: T[]): T[] {
  return [...lines].sort(
    (a, b) =>
      a.reservedRank - b.reservedRank ||
      (a.priority ?? Infinity) - (b.priority ?? Infinity) ||
      last(a.deliveryDue).localeCompare(last(b.deliveryDue)) ||
      last(a.planDate).localeCompare(last(b.planDate)) ||
      a.orderId - b.orderId ||
      a.key.localeCompare(b.key, undefined, { numeric: true }),
  );
}

/** Kg of bars: bars x length x kg/m. */
export const barsKg = (bars: number, barMm: number, kgPerM: number | null) => (kgPerM === null ? null : Math.round(bars * (barMm / 1000) * kgPerM * 1000) / 1000);

export interface CutSettingsLite {
  kerfMm: number;
  endAllowanceMm: number;
}

export interface BarPatternOut {
  /** Cut lengths of one bar (mm), longest first. */
  cuts: number[];
  bars: number;
  /** Scrap / left-over per bar (mm) after cuts, kerf and end trim. */
  scrapMm: number;
  scrapPct: number;
}

export interface CutPlanOut {
  patterns: BarPatternOut[];
  /** Pieces per line key. */
  alloc: Map<string, number>;
  barsUsed: number;
  /** Bars that got no piece (nothing open fits / open work covered). */
  barsIdle: number;
  pieces: number;
  /** Average scrap % over the bars used. */
  scrapPct: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Cut `bars` bars of `barMm` for the open lines (sorted here by priority).
 *  1. Pieces are taken from the top of the priority list until they would fill the bars.
 *  2. They are nested first-fit-decreasing into the bars.
 *  3. The left-over of each bar is filled with the next pieces (priority order) that still fit.
 *  4. The pieces of each length go to the lines in priority order.
 * Bars cut alike are one pattern repeated.
 */
export function planBars(barMm: number, bars: number, lines: OpenLine[], s: CutSettingsLite): CutPlanOut {
  const order = sortOpen(lines).filter((l) => l.open > 0 && l.lengthMm > 0 && consumedMm([l.lengthMm], s.kerfMm) + s.endAllowanceMm <= barMm);
  const fits = (cuts: number[], len: number) => consumedMm([...cuts, len], s.kerfMm) + s.endAllowanceMm <= barMm;
  const capacity = bars * (barMm - s.endAllowanceMm + s.kerfMm);
  // 1. Pool from the top of the list.
  const left = new Map(order.map((l) => [l.key, l.open]));
  const pool: number[] = [];
  let need = capacity;
  for (const l of order) {
    while (need > 0 && left.get(l.key)! > 0) {
      pool.push(l.lengthMm);
      left.set(l.key, left.get(l.key)! - 1);
      need -= l.lengthMm + s.kerfMm;
    }
    if (need <= 0) break;
  }
  // 2. First-fit decreasing.
  const binCuts: number[][] = [];
  const unplaced: number[] = [];
  for (const len of [...pool].sort((a, b) => b - a)) {
    const bin = binCuts.find((c) => fits(c, len));
    if (bin) bin.push(len);
    else if (binCuts.length < bars) binCuts.push([len]);
    else unplaced.push(len);
  }
  // Pool pieces not placed go back to the open list.
  const back = new Map<number, number>();
  for (const len of unplaced) back.set(len, (back.get(len) ?? 0) + 1);
  for (const l of order) {
    const b = back.get(l.lengthMm) ?? 0;
    if (!b) continue;
    const taken = l.open - left.get(l.key)!;
    const ret = Math.min(b, taken);
    left.set(l.key, left.get(l.key)! + ret);
    back.set(l.lengthMm, b - ret);
  }
  // 3. Fill the left-over with the next pieces that fit (priority order).
  for (const l of order) {
    while (left.get(l.key)! > 0) {
      const bin = binCuts.find((c) => fits(c, l.lengthMm)) ?? (binCuts.length < bars ? (binCuts.push([]), binCuts[binCuts.length - 1]) : null);
      if (!bin) break;
      bin.push(l.lengthMm);
      left.set(l.key, left.get(l.key)! - 1);
    }
  }
  // 4. Pieces per length to the lines in priority order.
  const perLen = new Map<number, number>();
  for (const c of binCuts) for (const len of c) perLen.set(len, (perLen.get(len) ?? 0) + 1);
  const alloc = new Map<string, number>();
  for (const l of order) {
    const avail = perLen.get(l.lengthMm) ?? 0;
    const n = Math.min(avail, l.open);
    if (n > 0) {
      alloc.set(l.key, n);
      perLen.set(l.lengthMm, avail - n);
    }
  }
  const groups = new Map<string, BarPatternOut>();
  let scrapSum = 0;
  for (const c of binCuts.filter((x) => x.length)) {
    const cuts = [...c].sort((a, b) => b - a);
    const scrap = Math.max(0, barMm - consumedMm(cuts, s.kerfMm) - s.endAllowanceMm);
    scrapSum += scrap;
    const k = cuts.join(',');
    const g = groups.get(k);
    if (g) g.bars++;
    else groups.set(k, { cuts, bars: 1, scrapMm: scrap, scrapPct: r2((scrap / barMm) * 100) });
  }
  const used = binCuts.filter((x) => x.length).length;
  return {
    patterns: [...groups.values()].sort((a, b) => b.bars - a.bars),
    alloc,
    barsUsed: used,
    barsIdle: Math.max(0, bars - used),
    pieces: [...alloc.values()].reduce((a, n) => a + n, 0),
    scrapPct: used ? r2((scrapSum / (used * barMm)) * 100) : 0,
  };
}

export interface MachineLite {
  id: number;
  code: string;
  operation: string;
}

/** Default machine of an operation: the first working machine of that operation in the machine master order. */
export function defaultMachine(op: Operation, machines: MachineLite[]): MachineLite | null {
  return machines.find((m) => m.operation === op) ?? null;
}

/** Register "INVOLVE PROCESS" names -> operations (galvanising / segregation / packing are not machine work). */
const PROCESS_OPS: Record<string, Operation> = {
  PUNCHING: 'PUNCHING',
  BENDING: 'BENDING',
  WELDING: 'WELDING',
  NOTCHING: 'NOTCHING',
  MARKING: 'NUMBERING',
  NUMBERING: 'NUMBERING',
  THREADING: 'THREADING',
  THEAREDING: 'THREADING',
  DRILLING: 'DRILLING',
  ANNEALING: 'ANNEALING',
};

/** Operations after cutting from the register route (e.g. ["CUTTING","PUNCHING","MARKING","GALVANISING"]). */
export function routeFromRegister(route: string[]): Operation[] {
  const out: Operation[] = [];
  for (const r of route) {
    const op = PROCESS_OPS[String(r).trim().toUpperCase()];
    if (op && !out.includes(op)) out.push(op);
  }
  return out;
}

export interface EntryCheck {
  /** Made on this operation after the entry. */
  madeAfter: number;
  /** Pieces above planned after the entry (0 = none). */
  excess: number;
  /** Pieces within plan this entry adds (booked to the order / mark); negative for a correction. */
  booked: number;
  warnings: string[];
  /** The card line is complete (last operation made = planned). */
  lineClosed: boolean;
}

/**
 * One entry (a new row) of `qty` made on an operation of a card line. Negative = correction (remark
 * required). Made more than planned -> warning + flag; more than the previous operation -> warning.
 */
export function checkEntry(a: { planned: number; madeBefore: number; qty: number; remark: string; prevOpMade: number | null; prevOpLabel?: string; isLastOp: boolean; lastOpMadeAfter?: number }): EntryCheck {
  if (!Number.isInteger(a.qty) || a.qty === 0) throw new Error('Quantity must be a whole number (negative only for a correction).');
  if (a.qty < 0 && !a.remark.trim()) throw new Error('A correction (negative quantity) needs a remark.');
  const madeAfter = a.madeBefore + a.qty;
  if (madeAfter < 0) throw new Error(`Correction is more than made so far (${a.madeBefore}).`);
  const warnings: string[] = [];
  const excess = Math.max(0, madeAfter - a.planned);
  if (excess > 0) warnings.push(`More than planned: ${madeAfter} made against ${a.planned} planned (${excess} excess, flagged to Puja).`);
  if (a.prevOpMade !== null && madeAfter > a.prevOpMade) warnings.push(`${madeAfter} made here but only ${a.prevOpMade} done on the previous operation${a.prevOpLabel ? ` (${a.prevOpLabel})` : ''}.`);
  const booked = Math.min(madeAfter, a.planned) - Math.min(a.madeBefore, a.planned);
  const lastMade = a.isLastOp ? madeAfter : (a.lastOpMadeAfter ?? 0);
  return { madeAfter, excess, booked, warnings, lineClosed: a.planned > 0 && lastMade >= a.planned };
}

/** Entry without a card: allowed only as "Other (not planned)" with a remark (operation free), flagged. */
export function checkUnplanned(remark: string, pieces: number): string | null {
  if (!remark.trim()) return 'A remark is mandatory for "Other (not planned)" work.';
  if (!Number.isInteger(pieces) || pieces <= 0) return 'Pieces must be a whole number above 0.';
  return null;
}

/** Largest gap (minutes) between consecutive entry times (ISO strings, any order). */
export function idleGapMinutes(times: string[]): number {
  const t = times.map((x) => Date.parse(x)).filter(Number.isFinite).sort((a, b) => a - b);
  let gap = 0;
  for (let i = 1; i < t.length; i++) gap = Math.max(gap, t[i] - t[i - 1]);
  return Math.round(gap / 60000);
}

/** "113 × 50 + 2 × 120" for the cuts of one bar. */
export function patternText(cuts: number[]): string {
  const m = new Map<number, number>();
  for (const c of cuts) m.set(c, (m.get(c) ?? 0) + 1);
  return [...m.entries()].map(([len, n]) => (n > 1 ? `${n} × ${len}` : String(len))).join(' + ');
}

/** Card no. PC-YYMMDD-NNN. */
export const cardNo = (date: string, n: number) => `PC-${date.slice(2, 4)}${date.slice(5, 7)}${date.slice(8, 10)}-${String(n).padStart(3, '0')}`;
