// Daily Plan -> production card -> entry (Puja's build guide 01-12-2026). Pure functions, unit-tested
// in tests/dailyPlan.test.ts.
//
//  STEP 1  Daily Plan (Admin / Puja every morning): section + bar length + bars. Kg = bars x length x kg/m.
//  STEP 3  Auto mapping: open BOM lines of the section (all orders) in priority order (priority level,
//          delivery due, oldest planning date; bars reserved for the line first), an order's marks in
//          BOM set rounds. Each bar takes the next pieces of that list, the left-over is filled with
//          the best fit of the other pieces (mixed lengths / orders allowed, kerf per cut, Puja
//          06-12-2026: 5940 ISMC 75x40 = 3x1476 + 3x385 + 4x75). Every cut carries its order tag
//          (PO + mark). One card per plan line, card lines per mark.
//  STEP 6  Entry: every quantity typed is a new row (corrections are negative rows with a remark).
//          Above planned -> flag to Puja; more than the previous operation -> warning.

import { bestFill, consumedMm } from './lotMapping';
import type { Operation } from './machines';
import { comparePriorityKey } from './stagePriority';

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
  /** Mark priority at cutting (mark_stage_priority, 1 = highest; src/lib/planning/markPriority.ts), null / absent = none. */
  markPriority?: number | null;
  /** Delivery due date YYYY-MM-DD, null = none. */
  deliveryDue: string | null;
  /** Planning date (planning register / order date) YYYY-MM-DD, null = unknown. */
  planDate: string | null;
  partCode: string | null;
  /**
   * Pieces of this mark per set of its order (BOM qty per set). When set, the order's lines are cut in
   * set rounds (qty per set of every mark per round), so whole sets come out. Not set = the line on its own.
   */
  qtyPerSet?: number | null;
}

const last = (s: string | null) => s ?? '9999-12-31';

/** Priority order: reserved bars first, mark priority (P1 first), order priority level, delivery due date, oldest planning date, order, key. */
export function sortOpen<T extends OpenLine>(lines: T[]): T[] {
  return [...lines].sort(
    (a, b) =>
      a.reservedRank - b.reservedRank ||
      // One priority rule for every stage (src/lib/planning/stagePriority.ts): mark priority at cutting, order priority, due.
      comparePriorityKey({ markPriority: a.markPriority ?? null, orderRank: a.priority, due: a.deliveryDue }, { markPriority: b.markPriority ?? null, orderRank: b.priority, due: b.deliveryDue }) ||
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

/** One cut piece of a bar with its order tag (PO + mark), printed on the card so pieces are not mixed up. */
export interface CutTag {
  lengthMm: number;
  orderId: number;
  poNumber?: string;
  markNo: string;
  /** Open line key (BOM piece id). */
  key: string;
}

export interface BarPatternOut {
  /** Cut lengths of one bar (mm), longest first. */
  cuts: number[];
  /** The same cuts with their order tag (same order as `cuts`). Missing on plans made before 06-12-2026. */
  tags?: CutTag[];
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

interface SeqPiece extends CutTag {
  /** Set round (whole set of an order, or one piece of a line without qty per set). */
  round: number;
}

const tagOf = (l: CutTag): CutTag => ({ lengthMm: l.lengthMm, orderId: l.orderId, poNumber: l.poNumber, markNo: l.markNo, key: l.key });

/**
 * Pieces of the open lines (already in priority order) in cutting order. Lines of an order with a qty per
 * set are one group cut in set rounds (qty per set of every mark per round; marks with the same mark
 * priority together); a line without it is a group of its own. Groups come in the order of their first line.
 */
export function setRoundSequence(lines: OpenLine[]): SeqPiece[] {
  const groups = new Map<string, OpenLine[]>();
  for (const l of lines) {
    // Marks with a mark priority (P1 …) are their own set-round group per order, so they are cut before the order's other marks.
    const g = l.qtyPerSet && l.qtyPerSet > 0 ? `o${l.orderId}|p${l.markPriority ?? ''}` : `k${l.key}`;
    const list = groups.get(g) ?? [];
    list.push(l);
    groups.set(g, list);
  }
  const out: SeqPiece[] = [];
  let round = 0;
  for (const g of groups.values()) {
    const sets = !!(g[0].qtyPerSet && g[0].qtyPerSet > 0);
    const left = new Map(g.map((l) => [l.key, l.open]));
    let more = true;
    while (more) {
      more = false;
      round++;
      for (const l of g) {
        const has = left.get(l.key)!;
        const n = sets ? Math.min(has, Math.max(1, Math.round(l.qtyPerSet!))) : has;
        for (let i = 0; i < n; i++) out.push({ ...tagOf(l), round: sets ? round : ++round });
        left.set(l.key, has - n);
        if (has - n > 0) more = true;
      }
    }
  }
  return out;
}

const countLens = (lens: number[]) => {
  const m = new Map<number, number>();
  for (const l of lens) m.set(l, (m.get(l) ?? 0) + 1);
  return m;
};

/** Lengths of `after` that are not in `before` (multiset difference). */
function extraLens(after: number[], before: number[]): number[] {
  const b = countLens(before);
  const out: number[] = [];
  for (const l of after) {
    const n = b.get(l) ?? 0;
    if (n > 0) b.set(l, n - 1);
    else out.push(l);
  }
  return out;
}

/**
 * Cut `bars` bars of `barMm` for the open lines of a section (all orders; sorted here by priority).
 *  1. The pieces are lined up in priority order, an order's marks in BOM set rounds (`qtyPerSet`), and
 *     whole rounds are taken from the top until they fill the bars (the "window").
 *  2. Each bar takes the next pieces of the window as long as they fit (so a bar carries a set mix), then
 *     the left-over is filled with the best fit (least left-over) from all open pieces of the section, a
 *     length always from the highest-priority piece first. Mixed lengths and orders on one bar are
 *     allowed; kerf per cut, end trim per bar.
 *  3. Every cut keeps its order tag (PO + mark); `alloc` = pieces per line from the tags.
 * Bars cut alike (same tags) are one pattern repeated.
 */
export function planBars(barMm: number, bars: number, lines: OpenLine[], s: CutSettingsLite): CutPlanOut {
  const usable = barMm - s.endAllowanceMm;
  const order = sortOpen(lines).filter((l) => l.open > 0 && l.lengthMm > 0 && consumedMm([l.lengthMm], s.kerfMm) <= usable);
  const seq = setRoundSequence(order);
  const used = seq.map(() => false);
  // 1. Window: whole rounds from the top until the bars are full.
  let need = bars * (usable + s.kerfMm);
  let win = 0;
  while (win < seq.length && (need > 0 || seq[win].round === seq[win - 1]?.round)) {
    need -= seq[win].lengthMm + s.kerfMm;
    win++;
  }
  const counts = (from: number, to: number, extra: number[] = []) => {
    const m = countLens(extra);
    for (let i = from; i < to; i++) if (!used[i]) m.set(seq[i].lengthMm, (m.get(seq[i].lengthMm) ?? 0) + 1);
    return m;
  };
  /** Take the first free pieces of [from, to) with these lengths. */
  const take = (lens: number[], from: number, to: number) => {
    const got: SeqPiece[] = [];
    for (const len of lens) {
      for (let i = from; i < to; i++) {
        if (used[i] || seq[i].lengthMm !== len) continue;
        used[i] = true;
        got.push(seq[i]);
        break;
      }
    }
    return got;
  };
  const barTags: SeqPiece[][] = [];
  const index = new Map(seq.map((p, i) => [p, i]));
  for (let b = 0; b < bars; b++) {
    if (!used.slice(0, win).includes(false)) win = seq.length; // window done: the rest moves up
    // 2a. Next pieces of the window as long as they fit.
    const cur: SeqPiece[] = [];
    for (let i = 0; i < win; i++) {
      if (used[i]) continue;
      if (consumedMm([...cur.map((p) => p.lengthMm), seq[i].lengthMm], s.kerfMm) > usable) break;
      cur.push(seq[i]);
    }
    if (!cur.length) break;
    const prefix = cur.map((p) => p.lengthMm);
    for (const p of cur) used[index.get(p)!] = true;
    // 2b. Best fill of the left-over from all open pieces (any length / order); a length is taken from
    //     the highest-priority piece first.
    const fill = bestFill(usable, prefix, counts(0, seq.length, prefix), s.kerfMm, new Set());
    cur.push(...take(extraLens(fill, prefix), 0, seq.length));
    barTags.push(cur.sort((x, y) => y.lengthMm - x.lengthMm || index.get(x)! - index.get(y)!));
  }
  // 3. Patterns (same tags = one pattern repeated) and pieces per line.
  const groups = new Map<string, BarPatternOut>();
  const alloc = new Map<string, number>();
  let scrapSum = 0;
  for (const t of barTags) {
    const cuts = t.map((p) => p.lengthMm);
    const scrap = Math.max(0, usable - consumedMm(cuts, s.kerfMm));
    scrapSum += scrap;
    for (const p of t) alloc.set(p.key, (alloc.get(p.key) ?? 0) + 1);
    const k = t.map((p) => `${p.lengthMm}:${p.key}`).join('|');
    const g = groups.get(k);
    if (g) g.bars++;
    else groups.set(k, { cuts, tags: t.map(tagOf), bars: 1, scrapMm: scrap, scrapPct: r2((scrap / barMm) * 100) });
  }
  const usedBars = barTags.length;
  return {
    patterns: [...groups.values()],
    alloc,
    barsUsed: usedBars,
    barsIdle: Math.max(0, bars - usedBars),
    pieces: [...alloc.values()].reduce((a, n) => a + n, 0),
    scrapPct: usedBars ? r2((scrapSum / (usedBars * barMm)) * 100) : 0,
  };
}

const tagText = (t: CutTag | undefined) => (t ? `[${[t.poNumber, t.markNo].filter(Boolean).join(' ')}]` : '[–]');

/**
 * Card lines per bar pattern: "Bar 1 (5940): 1476 [PO-A SC-1] ×3 + 385 [PO-B CL-12] ×3 + 75 [PO-A SC-9] ×4".
 * Repeated bars read "Bars 2–5 (…)". Plans without tags (before 06-12-2026) show "[–]".
 */
export function barPatternLines(patterns: { cuts: number[]; tags?: CutTag[] | null; bars: number }[], barMm: number): string[] {
  const out: string[] = [];
  let n = 1;
  for (const p of patterns) {
    const tags = Array.isArray(p.tags) && p.tags.length === p.cuts.length ? p.tags : null;
    const parts: { len: number; tag: string; qty: number }[] = [];
    p.cuts.forEach((len, i) => {
      const tag = tagText(tags?.[i]);
      const prev = parts[parts.length - 1];
      if (prev && prev.len === len && prev.tag === tag) prev.qty++;
      else parts.push({ len, tag, qty: 1 });
    });
    const head = p.bars > 1 ? `Bars ${n}–${n + p.bars - 1}` : `Bar ${n}`;
    out.push(`${head} (${barMm}): ${parts.map((x) => `${x.len} ${x.tag}${x.qty > 1 ? ` ×${x.qty}` : ''}`).join(' + ')}`);
    n += p.bars;
  }
  return out;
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
    const k = String(r).trim().toUpperCase();
    // "ANIL" / "ANIL OUT" / "ANNEAL…" in the register = annealing (user 05-12-2026; Puja 26-12-2026 annealing missing in plans)
    const op = PROCESS_OPS[k] ?? (/^(ANIL|ANEAL|ANNEAL)/.test(k) ? 'ANNEALING' : undefined);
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
