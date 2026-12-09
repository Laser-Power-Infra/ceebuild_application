/**
 * Surplus of bars held for one order, offered to other orders (Puja 09-12-2026, FLAT50X6_SURPLUS_0912: Flat 50x6
 * 6000 bars held for Lanarsy PO 112 – 154 kept for its indent + 17 assigned through approval #14).
 *
 * Pure (tests/surplusTransfer.test.ts):
 *  - the held bars are split by source (kept for an indent / assigned through an approval);
 *  - the holding order is served FIRST: its open pieces are nested on the held bars with the cutting optimizer
 *    (planBars – priority order, best fill, kerf per cut, end trim per bar; store bars are measured, so no plus
 *    supply allowance); surplus = held − bars it needs, never negative, nothing when its pieces do not all fit;
 *  - the surplus goes to the next orders one after the other (one order per bar), each nested the same way;
 *  - the bars of each order are taken from the held rows (one row when one row is enough, else in the order given).
 */
import { planBars, type CutPlanOut, type CutSettingsLite, type OpenLine } from '@/lib/planning/dailyPlan';

export interface HeldRow {
  id: number;
  lengthMm: number;
  qty: number;
  /** Plain words: "Kept for IND-2-4" / "Assigned – approval #14". */
  source: string;
}

/** Loose mark key: case, spaces, hyphens and other symbols ignored ("FH 1" = "FH-1" = "fh1"). */
export const looseMark = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Same mark, loosely – also the last part of a "<drawing>/<mark>" mark, and a mark with a leading assembly prefix
 * "<digits>-" (KESCo "1-FH-1", "3-FH-1" = FH-1). "FH-1" never matches "FH-10" / "1-FH-10", "A1-KIT" never "A1-KIT2".
 */
export function markMatch(stored: string, want: string): boolean {
  const w = looseMark(want);
  if (!w) return false;
  const segs = String(stored ?? '').split(/[/\\|]/);
  return [String(stored ?? ''), ...segs].some((s) => looseMark(s) === w || looseMark(s.trim().replace(/^\d+\s*[-_ ]\s*/, '')) === w);
}

/** Held bars per source with their store rows. */
export function splitHeld(rows: HeldRow[]): { source: string; bars: number; rows: number[] }[] {
  const m = new Map<string, { source: string; bars: number; rows: number[] }>();
  for (const r of rows) {
    if (!(r.qty > 0)) continue;
    const g = m.get(r.source) ?? { source: r.source, bars: 0, rows: [] };
    g.bars += r.qty;
    g.rows.push(r.id);
    m.set(r.source, g);
  }
  return [...m.values()];
}

/** Surplus = held − needed, never negative. */
export const surplusBars = (held: number, needed: number) => Math.max(0, Math.floor(held) - Math.ceil(needed));

export interface BarGroup {
  lengthMm: number;
  bars: number;
}

export interface NestResult {
  /** Bars used per bar length. */
  used: BarGroup[];
  barsUsed: number;
  /** Pieces placed per open line key. */
  placed: Map<string, number>;
  /** Pieces that did not fit on the bars given. */
  unplaced: { key: string; markNo: string; lengthMm: number; pcs: number }[];
  /** Cutting optimizer result per bar length (patterns for the report). */
  plans: { lengthMm: number; plan: CutPlanOut }[];
}

/** Nest the open lines on the bar groups (longest bars first), as many bars as the pieces need. */
export function nestOnBars(groups: BarGroup[], lines: OpenLine[], s: CutSettingsLite): NestResult {
  const open = lines.map((l) => ({ ...l }));
  const placed = new Map<string, number>();
  const used: BarGroup[] = [];
  const plans: NestResult['plans'] = [];
  for (const g of [...groups].filter((x) => x.bars > 0).sort((a, b) => b.lengthMm - a.lengthMm)) {
    const live = open.filter((l) => l.open > 0);
    if (!live.length) break;
    const plan = planBars(g.lengthMm, g.bars, live, s);
    if (!plan.barsUsed) continue;
    used.push({ lengthMm: g.lengthMm, bars: plan.barsUsed });
    plans.push({ lengthMm: g.lengthMm, plan });
    for (const l of open) {
      const n = plan.alloc.get(l.key) ?? 0;
      if (!n) continue;
      l.open -= n;
      placed.set(l.key, (placed.get(l.key) ?? 0) + n);
    }
  }
  return {
    used,
    barsUsed: used.reduce((a, u) => a + u.bars, 0),
    placed,
    unplaced: open.filter((l) => l.open > 0).map((l) => ({ key: l.key, markNo: l.markNo, lengthMm: l.lengthMm, pcs: l.open })),
    plans,
  };
}

const minus = (groups: BarGroup[], used: BarGroup[]): BarGroup[] =>
  groups.map((g) => ({ lengthMm: g.lengthMm, bars: Math.max(0, g.bars - used.filter((u) => u.lengthMm === g.lengthMm).reduce((a, u) => a + u.bars, 0)) }));

export interface ServeOut {
  key: string;
  label: string;
  nest: NestResult;
  /** Bars given to this order per length. */
  bars: BarGroup[];
  /** Bars still free after this order. */
  left: BarGroup[];
}

/**
 * The holding order first, then the others one after the other on what is left. Returns the holder's need, the
 * surplus (per length, never negative; none when the holder's pieces do not all fit) and the share of each order.
 */
export function serveSurplus(
  held: BarGroup[],
  holder: OpenLine[],
  takers: { key: string; label: string; lines: OpenLine[] }[],
  s: CutSettingsLite,
): { holder: NestResult; surplus: BarGroup[]; surplusBars: number; shortForHolder: boolean; takers: ServeOut[] } {
  const own = nestOnBars(held, holder, s);
  const short = own.unplaced.length > 0;
  let left = short ? held.map((g) => ({ lengthMm: g.lengthMm, bars: 0 })) : minus(held, own.used);
  const surplus = left.map((g) => ({ ...g }));
  const out: ServeOut[] = [];
  for (const t of takers) {
    const nest = nestOnBars(left, t.lines, s);
    left = minus(left, nest.used);
    out.push({ key: t.key, label: t.label, nest, bars: nest.used, left: left.map((g) => ({ ...g })) });
  }
  return { holder: own, surplus, surplusBars: surplus.reduce((a, g) => a + g.bars, 0), shortForHolder: short, takers: out };
}

/**
 * Store rows for each take (order key + bar length + bars), rows in the order given (preferred source first): the
 * first row that holds all the bars when there is one (one request for Puja), else the rows in the order given.
 */
export function pickRows(rows: HeldRow[], takes: { key: string; lengthMm: number; bars: number }[]): { key: string; rowId: number; lengthMm: number; bars: number; source: string }[] {
  const left = new Map(rows.map((r) => [r.id, r.qty]));
  const out: { key: string; rowId: number; lengthMm: number; bars: number; source: string }[] = [];
  for (const t of takes) {
    let need = Math.max(0, Math.floor(t.bars));
    const same = rows.filter((r) => r.lengthMm === t.lengthMm && (left.get(r.id) ?? 0) > 0);
    const one = same.find((r) => (left.get(r.id) ?? 0) >= need);
    const order = one ? [one] : same;
    for (const r of order) {
      if (need <= 0) break;
      const n = Math.min(need, left.get(r.id) ?? 0);
      if (n <= 0) continue;
      left.set(r.id, (left.get(r.id) ?? 0) - n);
      need -= n;
      out.push({ key: t.key, rowId: r.id, lengthMm: t.lengthMm, bars: n, source: r.source });
    }
  }
  return out;
}
