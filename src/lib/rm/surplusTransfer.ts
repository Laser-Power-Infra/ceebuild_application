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

// ------------------------------------------------------------------ surplus shared by priority + least wastage

/** One surplus bar as cut: its pieces with their order tag, the owning order and the scrap. */
export interface SharedBar {
  lengthMm: number;
  /** Order with the most steel on the bar (tie: the higher-priority order) – the bar is requested for it. */
  ownerOrderId: number;
  cuts: { orderId: number; key: string; markNo: string; lengthMm: number }[];
  scrapMm: number;
}

export interface ShareResult {
  bars: SharedBar[];
  /** Pieces placed per open line key. */
  placed: Map<string, number>;
  unplaced: { key: string; orderId: number; markNo: string; lengthMm: number; pcs: number }[];
  scrapMm: number;
  barsUsed: number;
}

const rankOf = (lines: OpenLine[]) => {
  const m = new Map<number, number>();
  for (const l of sortOpenLike(lines)) if (!m.has(l.orderId)) m.set(l.orderId, m.size);
  return m;
};
const sortOpenLike = (lines: OpenLine[]) =>
  [...lines].sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity) || (a.deliveryDue ?? '9999').localeCompare(b.deliveryDue ?? '9999') || a.orderId - b.orderId);

/** Owner of a bar: most mm of pieces; tie = the higher-priority order (`rank`, lower first). */
export function barOwner(cuts: { orderId: number; lengthMm: number }[], rank: Map<number, number>): number {
  const mm = new Map<number, number>();
  for (const c of cuts) mm.set(c.orderId, (mm.get(c.orderId) ?? 0) + c.lengthMm);
  return [...mm].sort((a, b) => b[1] - a[1] || (rank.get(a[0]) ?? Infinity) - (rank.get(b[0]) ?? Infinity) || a[0] - b[0])[0][0];
}

/**
 * MIXED (Puja 09-12-2026 "least wastage with priority allocation"): all receiving orders' open pieces nested together
 * on the surplus bars with the cutting optimizer (planBars – pieces in priority order, best fill of every left-over
 * mixing lengths and orders, order tag on every cut). Each bar is then owned by the order with the most steel on it.
 */
export function shareMixed(groups: BarGroup[], lines: OpenLine[], s: CutSettingsLite): ShareResult {
  const open = lines.map((l) => ({ ...l }));
  const rank = rankOf(lines);
  const bars: SharedBar[] = [];
  const placed = new Map<string, number>();
  for (const g of [...groups].filter((x) => x.bars > 0).sort((a, b) => b.lengthMm - a.lengthMm)) {
    const live = open.filter((l) => l.open > 0);
    if (!live.length) break;
    const plan = planBars(g.lengthMm, g.bars, live, s);
    for (const p of plan.patterns) {
      const cuts = (p.tags ?? []).map((t) => ({ orderId: t.orderId, key: t.key, markNo: t.markNo, lengthMm: t.lengthMm }));
      for (let i = 0; i < p.bars; i++) bars.push({ lengthMm: g.lengthMm, ownerOrderId: barOwner(cuts, rank), cuts, scrapMm: p.scrapMm });
    }
    for (const l of open) {
      const n = plan.alloc.get(l.key) ?? 0;
      if (!n) continue;
      l.open -= n;
      placed.set(l.key, (placed.get(l.key) ?? 0) + n);
    }
  }
  return {
    bars,
    placed,
    unplaced: open.filter((l) => l.open > 0).map((l) => ({ key: l.key, orderId: l.orderId, markNo: l.markNo, lengthMm: l.lengthMm, pcs: l.open })),
    scrapMm: bars.reduce((a, b) => a + b.scrapMm, 0),
    barsUsed: bars.length,
  };
}

/**
 * SEPARATE (the alternative): each order gets whole bars only – the bar count per order and length of the mixed
 * result – and its own pieces are nested on its own bars (left-overs filled only within the order). Bars an order
 * cannot fill stay surplus.
 */
export function shareSeparate(barsPerOrder: Map<number, BarGroup[]>, lines: OpenLine[], s: CutSettingsLite): ShareResult {
  const out: ShareResult = { bars: [], placed: new Map(), unplaced: [], scrapMm: 0, barsUsed: 0 };
  const orders = [...new Set(lines.map((l) => l.orderId))];
  for (const o of orders) {
    const mine = lines.filter((l) => l.orderId === o);
    const n = nestOnBars(barsPerOrder.get(o) ?? [], mine, s);
    for (const p of n.plans)
      for (const pat of p.plan.patterns) {
        const cuts = (pat.tags ?? []).map((t) => ({ orderId: t.orderId, key: t.key, markNo: t.markNo, lengthMm: t.lengthMm }));
        for (let i = 0; i < pat.bars; i++) out.bars.push({ lengthMm: p.lengthMm, ownerOrderId: o, cuts, scrapMm: pat.scrapMm });
      }
    for (const [k, v] of n.placed) out.placed.set(k, v);
    out.unplaced.push(...n.unplaced.map((u) => ({ ...u, orderId: o })));
  }
  out.scrapMm = out.bars.reduce((a, b) => a + b.scrapMm, 0);
  out.barsUsed = out.bars.length;
  return out;
}

/** Bars owned per order and length. */
export function ownedBars(r: ShareResult): Map<number, BarGroup[]> {
  const m = new Map<number, BarGroup[]>();
  for (const b of r.bars) {
    const list = m.get(b.ownerOrderId) ?? [];
    const g = list.find((x) => x.lengthMm === b.lengthMm);
    if (g) g.bars++;
    else list.push({ lengthMm: b.lengthMm, bars: 1 });
    m.set(b.ownerOrderId, list);
  }
  return m;
}

/** The better of the two: more steel placed first, then less scrap (mixed wins a tie). */
export function pickShare(mixed: ShareResult, separate: ShareResult): 'MIXED' | 'SEPARATE' {
  const mm = (r: ShareResult) => r.bars.reduce((a, b) => a + b.cuts.reduce((x, c) => x + c.lengthMm, 0), 0);
  const a = mm(mixed);
  const b = mm(separate);
  if (a !== b) return a > b ? 'MIXED' : 'SEPARATE';
  return separate.scrapMm < mixed.scrapMm ? 'SEPARATE' : 'MIXED';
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
