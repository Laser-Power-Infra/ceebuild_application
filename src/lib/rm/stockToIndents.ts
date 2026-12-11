// Free stock against open indent demand (Puja 09-12-2026, maintenance jobs STOCK_TO_INDENTS_0912 / INDENT_BALANCE_0912).
// Pure functions (tests/stockToIndents.test.ts); the job reads the DB and writes the report / approval requests.
//
//  Demand  = pieces (order · indent line · mark · cut length) of indent lines NOT covered by a purchase order.
//  Supply  = store rows in this order: offcuts (cut, no order) -> free uncut stock -> rows still to be added (GI pipe).
//            Rows on hold / Not to be cut / reserved / held by a pending request are never offered (the job leaves
//            them out); a row kept for one order (Flat 75x6 6000 × 7 for OZ26826-003) supplies only that order.
//  Match   = same section only, or an approved substitution of that order (need -> use, one way only); each bar
//            goes to ONE order (one stock-assign request per row -> order); the bar is nested with the existing
//            cutting optimizer (planBars: priority order, set rounds, best fill, kerf per cut); among the orders the
//            bar fits, the best fill (least left-over) is taken, then the order priority.
//  Scrap   = barWaste (lotMapping): left-over >= minimum offcut goes back to the offcut store, shorter = scrap.
//            A bar whose scrap is above maxScrapPct of its length is NOT taken: listed as an option.
//  Each bar is used once: the bars taken from a row never exceed its qty.
import { ffd } from '@/lib/planning/cutting';
import { planBars, type CutTag, type OpenLine } from '@/lib/planning/dailyPlan';
import { barWaste, consumedMm } from '@/lib/planning/lotMapping';

const r1 = (n: number) => Math.round(n * 10) / 10;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();

// ------------------------------------------------------------------ which indents are demand for stock

/** Puja 11-12-2026: "indents not issued, still in Draft, are not to be offered / proposed against stock". */
export const DRAFT_NOT_OFFERED = 'Draft indent – not offered against stock (issue the indent first)';

/**
 * An indent line can be demand for a stock proposal (free stock against indents, part of a line from store stock,
 * assign / auto-assign built from indent lines) only when its indent is not a Draft – Issued (and Legacy lines by their
 * own rule). The BOM-based open need (src/lib/satya/openNeed.ts) is not affected.
 */
export function stockDemandLine(indentStatus: string | null | undefined): boolean {
  return up(indentStatus) !== 'DRAFT';
}

// ------------------------------------------------------------------ PO coverage of an indent line

/** "Ordered by" names written by rules (routing / split): such a line has no PO yet. */
export const RULE_ORDERED_BY = ['Supplier routing rule', 'Purchase split rule'];

export interface CoverageIn {
  bars: number;
  bufferBars: number;
  orderRef: string | null;
  orderedToKind: string;
  orderedToName: string | null;
  orderedByName: string | null;
  orderedBars: number | null;
  /** Bars received against the line (receipt lots, not rejected). */
  receivedBars: number;
  /** Purchase desk status of the line (purchase_line_state), null = none. */
  purchaseStatus: string | null;
  /** Kg covered by ERP PO lines of the indent's CIND no. (0 = none). */
  erpKg: number;
  wtKg: number;
}

export interface Coverage {
  /** 0..1 share of the line's pieces covered by a PO / receipt / stock. */
  fraction: number;
  basis: string;
}

/**
 * How far an indent line is covered by a purchase order (same reading as the Purchase Desk / purchase position):
 * a PO no. on the line (app, Tally or mail PO – Aanchal R-PO-138 and its amendments are booked on the lines) at
 * ordered bars / bars; "Ordered to" a supplier / local purchase marked by a person; From stock; closed / received on
 * the purchase desk; bars received; ERP PO kg of the CIND indent. A line only routed by rule (no PO placed), Held
 * below 2 MT, Quote awaited or Not ordered is open.
 */
export function lineCoverage(l: CoverageIn): Coverage {
  const st = up(l.purchaseStatus);
  if (st === 'CANCELLED') return { fraction: 1, basis: 'Cancelled on the purchase desk' };
  if (['CLOSED', 'SHORT_CLOSED', 'RECEIVED', 'FROM_STOCK'].includes(st)) return { fraction: 1, basis: `Purchase desk: ${st.replace('_', ' ').toLowerCase()}` };
  if (l.orderedToKind === 'STOCK') return { fraction: 1, basis: 'From stock' };
  const bars = Math.max(1, l.bars);
  let fraction = 0;
  let basis = '';
  if (l.orderRef) {
    fraction = Math.min(1, (l.orderedBars ?? l.bars + l.bufferBars) / bars);
    basis = `PO ${l.orderRef}${l.orderedToName ? ` (${l.orderedToName})` : ''}`;
  } else if ((l.orderedToKind === 'SUPPLIER' || l.orderedToKind === 'LOCAL_PURCHASE') && l.orderedByName && !RULE_ORDERED_BY.includes(l.orderedByName)) {
    fraction = Math.min(1, (l.orderedBars ?? l.bars + l.bufferBars) / bars);
    basis = `${l.orderedToKind === 'SUPPLIER' ? 'Ordered' : 'Local purchase'} – ${l.orderedToName ?? 'supplier'} (marked by ${l.orderedByName})`;
  }
  if (l.receivedBars > 0 && l.receivedBars / bars > fraction) {
    fraction = Math.min(1, l.receivedBars / bars);
    basis = `${l.receivedBars} bar(s) received`;
  }
  if (l.erpKg > 0 && l.wtKg > 0 && l.erpKg / l.wtKg > fraction) {
    fraction = Math.min(1, l.erpKg / l.wtKg);
    basis = `ERP PO ${Math.round(l.erpKg)} kg`;
  }
  if (fraction > 0) return { fraction, basis };
  const open =
    l.orderedToKind === 'SUPPLIER' || l.orderedToKind === 'LOCAL_PURCHASE'
      ? `Routed to ${l.orderedToName ?? 'supplier'} – PO not placed`
      : l.orderedToKind === 'HELD'
        ? 'Held – below 2 MT'
        : l.orderedToKind === 'QUOTE_AWAITED'
          ? 'Quote awaited'
          : 'Not ordered';
  return { fraction: 0, basis: open };
}

// ------------------------------------------------------------------ pieces of an indent line

export interface PatternIn {
  sectionKey: string;
  barLengthMm: number;
  lineType: string;
  cuts: { markNo: string; lengthMm: number }[];
  count: number;
}
export interface LineIn {
  id: number;
  sectionKey: string;
  barLengthMm: number;
  lineType: string;
  forMark: string | null;
  piecesPerBar: number | null;
  bars: number;
}
export interface BomPieceIn {
  markNo: string;
  lengthMm: number;
  qty: number;
}
export interface LinePiece {
  markNo: string;
  lengthMm: number;
  pcs: number;
  /** PLAN = the indent's bar patterns; BOM = the marks of the line looked up in the BOM; BAR = not known, bar length used. */
  source: 'PLAN' | 'BOM' | 'BAR';
}

const markList = (s: string | null) =>
  String(s ?? '')
    .split(/[,;/]/)
    .map(up)
    .filter(Boolean);

/**
 * Pieces of each line of one indent. The indent's stored bar patterns (sectionKey + bar length + line type, a custom
 * line by its mark) are dealt to the lines in id order, as many bars as each line has (buffer bars carry no piece).
 * A line without patterns: its marks (for_mark) in the order's BOM, pieces that fit its bar, at most bars × pieces
 * per bar; else bars × pieces per bar at the bar length (flagged BAR).
 */
export function indentLinePieces(lines: LineIn[], patterns: PatternIn[], bom: BomPieceIn[], endAllowanceMm = 0): Map<number, LinePiece[]> {
  const out = new Map<number, LinePiece[]>();
  // Pattern bars per group, expanded in order.
  const groupKey = (sk: string, len: number, type: string, mark: string | null) => `${up(sk)}|${len}|${type}|${type === 'CUSTOM' ? up(mark) : ''}`;
  const pool = new Map<string, { cuts: { markNo: string; lengthMm: number }[]; left: number }[]>();
  for (const p of patterns) {
    if (!p || p.lineType === 'STOCK' || !Array.isArray(p.cuts) || !p.cuts.length || !(p.count > 0)) continue;
    const marks = [...new Set(p.cuts.map((c) => up(c.markNo)))];
    const k = groupKey(p.sectionKey, p.barLengthMm, p.lineType, p.lineType === 'CUSTOM' && marks.length === 1 ? marks[0] : null);
    (pool.get(k) ?? pool.set(k, []).get(k)!).push({ cuts: p.cuts, left: p.count });
  }
  for (const l of [...lines].sort((a, b) => a.id - b.id)) {
    const k = groupKey(l.sectionKey, l.barLengthMm, l.lineType, l.lineType === 'CUSTOM' ? (markList(l.forMark)[0] ?? null) : null);
    const ps = pool.get(k) ?? [];
    let need = l.bars;
    const acc = new Map<string, LinePiece>();
    for (const p of ps) {
      if (need <= 0) break;
      const n = Math.min(need, p.left);
      if (n <= 0) continue;
      p.left -= n;
      need -= n;
      for (const c of p.cuts) {
        const kk = `${up(c.markNo)}|${c.lengthMm}`;
        const a = acc.get(kk) ?? { markNo: c.markNo, lengthMm: c.lengthMm, pcs: 0, source: 'PLAN' as const };
        a.pcs += n;
        acc.set(kk, a);
      }
    }
    if (acc.size) {
      out.set(l.id, [...acc.values()]);
      continue;
    }
    // No pattern: the line's marks in the BOM.
    const marks = markList(l.forMark);
    const cap = l.bars * Math.max(1, l.piecesPerBar ?? 1);
    const usable = l.barLengthMm - endAllowanceMm;
    let cands = bom.filter((b) => marks.includes(up(b.markNo)) && b.lengthMm > 0 && b.lengthMm <= usable && b.qty > 0);
    // One piece per bar: the bar is the piece rounded up – only pieces close to the bar length.
    if ((l.piecesPerBar ?? 1) === 1 && cands.some((b) => b.lengthMm >= l.barLengthMm - 50)) cands = cands.filter((b) => b.lengthMm >= l.barLengthMm - 50);
    if (cands.length) {
      const got: LinePiece[] = [];
      let left = cap;
      for (const b of [...cands].sort((a, c) => c.lengthMm - a.lengthMm)) {
        if (left <= 0) break;
        const n = Math.min(left, Math.floor(b.qty));
        if (n <= 0) continue;
        got.push({ markNo: b.markNo, lengthMm: b.lengthMm, pcs: n, source: 'BOM' });
        left -= n;
      }
      out.set(l.id, got);
      continue;
    }
    out.set(l.id, cap > 0 ? [{ markNo: marks[0] ?? '–', lengthMm: Math.max(1, Math.floor(usable / Math.max(1, l.piecesPerBar ?? 1))), pcs: cap, source: 'BAR' }] : []);
  }
  return out;
}

// ------------------------------------------------------------------ matching

export interface DemandPiece {
  /** `${lineId}|${markNo}|${lengthMm}` */
  key: string;
  lineId: number;
  orderId: number;
  poNumber: string;
  indentNo: string;
  markNo: string;
  sectionKey: string;
  lengthMm: number;
  /** Open pieces (not covered by a PO). */
  pcs: number;
  /** Order priority rank (1 = highest), null = none. */
  rank: number | null;
  deliveryDue: string | null;
}

export type StockSource = 'OFFCUT' | 'FREE' | 'NEW';

export interface StockRowIn {
  /** null = a row still to be added (e.g. the GI pipe at store Q). */
  stockId: number | null;
  ref: string;
  source: StockSource;
  sectionKey: string;
  section: string;
  lengthMm: number;
  qty: number;
  /** Kept for this order only (never used elsewhere). */
  onlyOrderId?: number | null;
  onlyNote?: string | null;
}

export interface Substitution {
  orderId: number | null;
  /** Section the order needs (e.g. FLAT40X5). */
  needKey: string;
  /** Section that may be used for it (e.g. FLAT45X5). */
  useKey: string;
  note?: string | null;
}

export interface MatchSettings {
  kerfMm: number;
  endAllowanceMm: number;
  minOffcutMm: number;
  /** A bar whose scrap is above this % of its length is not taken (listed as an option). */
  maxScrapPct: number;
}

/** 'SAME' = same section, 'SUB' = an approved substitution of the order (need -> use, never the reverse), null = no. */
export function canSupply(needKey: string, useKey: string, orderId: number, subs: Substitution[]): 'SAME' | 'SUB' | null {
  if (up(needKey) === up(useKey)) return 'SAME';
  return subs.some((s) => (s.orderId === null || s.orderId === orderId) && up(s.needKey) === up(needKey) && up(s.useKey) === up(useKey)) ? 'SUB' : null;
}

export interface BarUse {
  ref: string;
  stockId: number | null;
  source: StockSource;
  sectionKey: string;
  section: string;
  stockLengthMm: number;
  orderId: number;
  poNumber: string;
  /** Bars cut this way. */
  bars: number;
  /** Cuts of one bar (order tag per cut). */
  cuts: CutTag[];
  /** Pieces per demand key over all `bars`. */
  pieces: Record<string, number>;
  remnantMm: number;
  remnantTo: 'OFFCUT_STORE' | 'SCRAP' | 'NONE';
  scrapMm: number;
  scrapPct: number;
  substitution: string | null;
}

export interface StockOption {
  ref: string;
  stockId: number | null;
  sectionKey: string;
  section: string;
  stockLengthMm: number;
  barsLeft: number;
  orderId: number;
  poNumber: string;
  cuts: CutTag[];
  scrapPct: number;
  substitution: string | null;
}

export interface StockLeft {
  ref: string;
  stockId: number | null;
  source: StockSource;
  sectionKey: string;
  section: string;
  lengthMm: number;
  barsLeft: number;
  reason: string;
}

export interface MatchResult {
  uses: BarUse[];
  options: StockOption[];
  left: StockLeft[];
  /** Pieces supplied per demand key, by source. */
  supplied: Map<string, { OFFCUT: number; FREE: number; NEW: number }>;
}

const SOURCE_ORDER: Record<StockSource, number> = { OFFCUT: 0, FREE: 1, NEW: 2 };

/** Stock rows in supply order: offcuts, free stock, rows to be added; shorter first within each (least waste). */
export function supplyOrder(rows: StockRowIn[]): StockRowIn[] {
  return [...rows].sort((a, b) => SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] || a.lengthMm - b.lengthMm || (a.stockId ?? Infinity) - (b.stockId ?? Infinity));
}

interface Trial {
  orderId: number;
  poNumber: string;
  cuts: CutTag[];
  leftMm: number;
  scrapMm: number;
  scrapPct: number;
  remnantMm: number;
  rank: number;
  due: string;
  sub: string | null;
}

/**
 * Match the stock rows to the open demand. Each bar goes to one order (one request per row -> order); per bar every
 * order the row may supply (same section / its substitution, kept rows only their order) is nested with planBars and
 * the best fill within the scrap limit wins (least left-over, then priority, then due date). Identical bars repeat
 * while the pieces last. Bars over the scrap limit are not taken – the best such pattern is an option.
 */
export function matchStock(demandIn: DemandPiece[], rowsIn: StockRowIn[], subs: Substitution[], s: MatchSettings): MatchResult {
  const demand = demandIn.map((d) => ({ ...d }));
  const open = new Map(demand.map((d) => [d.key, d.pcs]));
  const supplied = new Map<string, { OFFCUT: number; FREE: number; NEW: number }>();
  const uses: BarUse[] = [];
  const options: StockOption[] = [];
  const left: StockLeft[] = [];
  for (const row of supplyOrder(rowsIn)) {
    let bars = Math.max(0, Math.floor(row.qty));
    const base = { ref: row.ref, stockId: row.stockId, source: row.source, sectionKey: row.sectionKey, section: row.section, lengthMm: row.lengthMm };
    let optionNoted = false;
    let reason = '';
    while (bars > 0) {
      const usable = row.lengthMm - s.endAllowanceMm;
      const byOrder = new Map<number, { lines: OpenLine[]; sub: string | null; poNumber: string; rank: number; due: string }>();
      for (const d of demand) {
        const o = open.get(d.key) ?? 0;
        if (o <= 0 || d.lengthMm > usable) continue;
        if (row.onlyOrderId && d.orderId !== row.onlyOrderId) continue;
        const how = canSupply(d.sectionKey, row.sectionKey, d.orderId, subs);
        if (!how) continue;
        const g = byOrder.get(d.orderId) ?? { lines: [], sub: null, poNumber: d.poNumber, rank: d.rank ?? Infinity, due: d.deliveryDue ?? '9999-12-31' };
        g.lines.push({ key: d.key, orderId: d.orderId, poNumber: d.poNumber, markNo: d.markNo, lengthMm: d.lengthMm, open: o, reservedRank: 2, priority: d.rank, deliveryDue: d.deliveryDue, planDate: null, partCode: null });
        if (how === 'SUB') g.sub = `${d.sectionKey} supplied from ${row.sectionKey}`;
        byOrder.set(d.orderId, g);
      }
      if (!byOrder.size) {
        reason = uses.some((u) => u.ref === row.ref) ? 'Open demand covered – rest of the row stays free' : row.onlyOrderId ? (row.onlyNote ?? 'Kept for one order – no open piece of it fits') : 'No open indent piece of this section fits this length';
        break;
      }
      const trials: Trial[] = [];
      for (const [orderId, g] of byOrder) {
        const plan = planBars(row.lengthMm, 1, g.lines, { kerfMm: s.kerfMm, endAllowanceMm: s.endAllowanceMm });
        const cuts = plan.patterns[0]?.tags ?? [];
        if (!cuts.length) continue;
        const lens = cuts.map((c) => c.lengthMm);
        const w = barWaste(row.lengthMm, lens, s);
        trials.push({ orderId, poNumber: g.poNumber, cuts, leftMm: row.lengthMm - consumedMm(lens, s.kerfMm), scrapMm: w.scrapMm, scrapPct: r1((w.scrapMm / row.lengthMm) * 100), remnantMm: w.remnantMm, rank: g.rank, due: g.due, sub: g.sub });
      }
      const ok = trials.filter((t) => t.scrapPct <= s.maxScrapPct).sort((a, b) => a.leftMm - b.leftMm || a.rank - b.rank || a.due.localeCompare(b.due) || a.orderId - b.orderId);
      if (!ok.length) {
        const best = [...trials].sort((a, b) => a.scrapPct - b.scrapPct || a.rank - b.rank)[0];
        if (best && !optionNoted) {
          options.push({ ref: row.ref, stockId: row.stockId, sectionKey: row.sectionKey, section: row.section, stockLengthMm: row.lengthMm, barsLeft: bars, orderId: best.orderId, poNumber: best.poNumber, cuts: best.cuts, scrapPct: best.scrapPct, substitution: best.sub });
          optionNoted = true;
        }
        reason = best ? `Only matches above ${s.maxScrapPct} % scrap (best ${best.scrapPct} % for ${best.poNumber}) – see options` : 'No open indent piece of this section fits this length';
        break;
      }
      const t = ok[0];
      // Repeat the same bar while every piece on it is still open.
      const per = new Map<string, number>();
      for (const c of t.cuts) per.set(c.key, (per.get(c.key) ?? 0) + 1);
      let times = bars;
      for (const [k, n] of per) times = Math.min(times, Math.floor((open.get(k) ?? 0) / n));
      times = Math.max(1, times);
      const pieces: Record<string, number> = {};
      for (const [k, n] of per) {
        open.set(k, (open.get(k) ?? 0) - n * times);
        pieces[k] = n * times;
        const sup = supplied.get(k) ?? { OFFCUT: 0, FREE: 0, NEW: 0 };
        sup[row.source] += n * times;
        supplied.set(k, sup);
      }
      bars -= times;
      uses.push({
        ref: row.ref, stockId: row.stockId, source: row.source, sectionKey: row.sectionKey, section: row.section, stockLengthMm: row.lengthMm, orderId: t.orderId, poNumber: t.poNumber,
        bars: times, cuts: t.cuts, pieces, remnantMm: t.remnantMm, remnantTo: t.remnantMm > 0 ? 'OFFCUT_STORE' : t.leftMm > 0 ? 'SCRAP' : 'NONE', scrapMm: t.scrapMm, scrapPct: t.scrapPct, substitution: t.sub,
      });
    }
    if (bars > 0) left.push({ ...base, barsLeft: bars, reason: reason || 'Not used' });
  }
  return { uses: mergeUses(uses), options, left, supplied };
}

/** Uses of the same row -> order with the same cuts are one line (the request is per row -> order anyway). */
function mergeUses(uses: BarUse[]): BarUse[] {
  const m = new Map<string, BarUse>();
  for (const u of uses) {
    const k = `${u.ref}|${u.orderId}|${u.cuts.map((c) => `${c.key}`).join(',')}`;
    const g = m.get(k);
    if (!g) {
      m.set(k, { ...u, pieces: { ...u.pieces } });
      continue;
    }
    g.bars += u.bars;
    for (const [pk, n] of Object.entries(u.pieces)) g.pieces[pk] = (g.pieces[pk] ?? 0) + n;
  }
  return [...m.values()];
}

/** Bars per (stock row, order): what one stock-assign request asks for. */
export function requestsOf(uses: BarUse[]): { ref: string; stockId: number | null; orderId: number; poNumber: string; bars: number; pieces: Record<string, number>; uses: BarUse[] }[] {
  const m = new Map<string, { ref: string; stockId: number | null; orderId: number; poNumber: string; bars: number; pieces: Record<string, number>; uses: BarUse[] }>();
  for (const u of uses) {
    const k = `${u.ref}|${u.orderId}`;
    const g = m.get(k) ?? { ref: u.ref, stockId: u.stockId, orderId: u.orderId, poNumber: u.poNumber, bars: 0, pieces: {}, uses: [] };
    g.bars += u.bars;
    for (const [pk, n] of Object.entries(u.pieces)) g.pieces[pk] = (g.pieces[pk] ?? 0) + n;
    g.uses.push(u);
    m.set(k, g);
  }
  return [...m.values()];
}

// ------------------------------------------------------------------ balance to buy

/**
 * New bars of `barLengthMm` for the balance pieces (first-fit decreasing of the indent planner, plus supply
 * allowance as on new bars). A piece longer than the bar: one bar per piece (never silently dropped).
 */
export function barsToBuy(pieces: { markNo: string; lengthMm: number; qty: number }[], barLengthMm: number, s: { kerfMm: number; endAllowanceMm: number; nestPlusMm?: number }): number {
  const ps = pieces.filter((p) => p.qty > 0);
  if (!ps.length) return 0;
  const usable = barLengthMm - s.endAllowanceMm + (s.nestPlusMm ?? 0);
  const fit = ps.filter((p) => p.lengthMm <= usable);
  const over = ps.filter((p) => p.lengthMm > usable).reduce((a, p) => a + p.qty, 0);
  return (fit.length ? ffd(fit, barLengthMm, s.endAllowanceMm, s.kerfMm, [], s.nestPlusMm ?? 0).length : 0) + over;
}

export const barKg = (bars: number, lengthMm: number, kgPerM: number | null) => (kgPerM && kgPerM > 0 ? r3((bars * lengthMm * kgPerM) / 1000) : null);

/**
 * Stock pieces per indent line after approval (INDENT_BALANCE): the pieces the approved requests carried for the
 * line, at most its open pieces. Balance = open − from stock (never negative).
 */
export function lineBalance(openPcs: number, fromStockPcs: number): { fromStock: number; balance: number } {
  const f = Math.max(0, Math.min(openPcs, fromStockPcs));
  return { fromStock: f, balance: Math.max(0, openPcs - f) };
}
