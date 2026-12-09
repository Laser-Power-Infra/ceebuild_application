// Plates / flats cut from a WIDER flat of the same thickness (Puja 09-12-2026, LCC Chelligada PO 42008150, IND-5-1:
// "cover the To order plate lines from stock – rip / trim from a wider flat, same thickness"). Pure: no DB, no I/O
// (tests/ripNest.test.ts); the maintenance job LCC_PLATES_STOCK_0912 reads the BOM / store and writes requests / cards.
//
//  Fit      = same thickness, piece width <= bar width, piece length along the bar.
//  Nest     = pieces placed one after the other along the bar (first fit, open bars first, widest then longest
//             piece first), kerf from plan_settings between cuts (and before the left-over), end allowance off.
//  Rip      = the pieces of one width are cross-cut as ONE segment (n × length + (n − 1) × kerf) which is ripped
//             once: strip = bar width − piece width − kerf, along the segment. No rip when the width is the bar's.
//  Remnant  = the end left-over >= minimum offcut (plan_settings.min_offcut_mm, the existing scrap rule) goes back to
//             the offcut store (same bar width); shorter = scrap. A rip strip is a remnant only when it is that long
//             AND its width × thickness is a section of the section master (caller's isSection), else scrap.
//  Kg       = flats: width × thickness × 0.00785 kg/m (the standard weight rule); scrap = bar − pieces − remnants.
//  Choice   = between stock options the plan with the least scrap kg wins (then fewer bars, then the option order).

const r1 = (n: number) => Math.round(n * 10) / 10;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Standard flat / plate weight: width × thickness × 0.00785 kg/m. */
export const flatKg = (widthMm: number, thkMm: number, lengthMm: number) => r3((widthMm * thkMm * 0.00785 * lengthMm) / 1000);

export interface PlateSize {
  widthMm: number;
  thkMm: number;
}

/**
 * Width × thickness of a flat / plate from its text or key ("Flat/plate 150x10", "FLAT150X10", "Flat 10 × 150",
 * "PL 10 x 150"): the first two figures, the smaller one is the thickness. null = not a flat / plate or fewer than two
 * figures (a plate by thickness only, "PL 10", has no width – never guessed).
 */
export function flatDims(text: string | null | undefined): PlateSize | null {
  const t = String(text ?? '').toUpperCase().replace(/[×*]/g, 'X');
  if (!/(FLAT|FLT|PLATE|PLT|\bPL\b|^PL|^FL|^FT)/.test(t.replace(/\s+/g, ' ').trim())) return null;
  const nums = [...t.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0])).filter((n) => n > 0);
  if (nums.length < 2) return null;
  const [a, b] = nums;
  return { widthMm: Math.max(a, b), thkMm: Math.min(a, b) };
}

export interface RipSettings {
  kerfMm: number;
  endAllowanceMm: number;
  minOffcutMm: number;
}

export interface NeedPiece {
  /** Demand key (BOM piece id). */
  key: string;
  markNo: string;
  widthMm: number;
  thkMm: number;
  lengthMm: number;
  pcs: number;
}

export interface StockBar {
  rowId: number;
  label: string;
  widthMm: number;
  thkMm: number;
  lengthMm: number;
  /** Bars of the row that may be used. */
  bars: number;
  offcut: boolean;
}

export interface PlacedPiece {
  key: string;
  markNo: string;
  widthMm: number;
  lengthMm: number;
}

/** One physical bar being cut. */
export interface BarPlan {
  rowId: number;
  rowLabel: string;
  offcut: boolean;
  /** 1-based bar of the row in this plan. */
  barNo: number;
  lengthMm: number;
  widthMm: number;
  thkMm: number;
  placed: PlacedPiece[];
}

export interface Strip {
  widthMm: number;
  lengthMm: number;
  kg: number;
  remnant: boolean;
}

export interface Segment {
  /** Width of the pieces of this segment. */
  widthMm: number;
  rip: boolean;
  segLenMm: number;
  pieces: { key: string; markNo: string; lengthMm: number; pcs: number }[];
  strip: Strip | null;
}

export interface BarResult {
  rowId: number;
  rowLabel: string;
  offcut: boolean;
  barNo: number;
  lengthMm: number;
  widthMm: number;
  thkMm: number;
  segments: Segment[];
  /** Cut lengths in cutting order (segment by segment). */
  cuts: { key: string; markNo: string; lengthMm: number }[];
  endLeftMm: number;
  endRemnant: boolean;
  barKg: number;
  piecesKg: number;
  remnantKg: number;
  scrapKg: number;
  scrapPct: number;
}

const consumed = (lens: number[], kerf: number) => (lens.length ? lens.reduce((a, b) => a + b, 0) + (lens.length - 1) * kerf : 0);

const fitsBar = (b: BarPlan, p: { widthMm: number; thkMm: number; lengthMm: number }, s: RipSettings) =>
  p.thkMm === b.thkMm && p.widthMm <= b.widthMm && consumed([...b.placed.map((x) => x.lengthMm), p.lengthMm], s.kerfMm) <= b.lengthMm - s.endAllowanceMm;

/** Segments, strips, left-over, kg and scrap of one bar. */
export function barResult(b: BarPlan, s: RipSettings, isSection: (widthMm: number, thkMm: number) => boolean): BarResult {
  const order = [...b.placed].sort((x, y) => y.widthMm - x.widthMm || y.lengthMm - x.lengthMm || x.markNo.localeCompare(y.markNo));
  const widths = [...new Set(order.map((p) => p.widthMm))];
  const segments: Segment[] = widths.map((w) => {
    const ps = order.filter((p) => p.widthMm === w);
    const segLenMm = consumed(ps.map((p) => p.lengthMm), s.kerfMm);
    const pieces: Segment['pieces'] = [];
    for (const p of ps) {
      const e = pieces.find((x) => x.key === p.key && x.lengthMm === p.lengthMm);
      if (e) e.pcs++;
      else pieces.push({ key: p.key, markNo: p.markNo, lengthMm: p.lengthMm, pcs: 1 });
    }
    const rip = w < b.widthMm;
    const sw = rip ? Math.max(0, b.widthMm - w - s.kerfMm) : 0;
    const strip = rip && sw > 0 ? { widthMm: sw, lengthMm: segLenMm, kg: flatKg(sw, b.thkMm, segLenMm), remnant: segLenMm >= s.minOffcutMm && isSection(sw, b.thkMm) } : null;
    return { widthMm: w, rip, segLenMm, pieces, strip };
  });
  const lens = order.map((p) => p.lengthMm);
  const endLeftMm = Math.max(0, b.lengthMm - consumed(lens, s.kerfMm) - s.endAllowanceMm - (lens.length ? s.kerfMm : 0));
  const endRemnant = endLeftMm >= s.minOffcutMm;
  const barKg = flatKg(b.widthMm, b.thkMm, b.lengthMm);
  const piecesKg = r3(order.reduce((a, p) => a + flatKg(p.widthMm, b.thkMm, p.lengthMm), 0));
  const remnantKg = r3((endRemnant ? flatKg(b.widthMm, b.thkMm, endLeftMm) : 0) + segments.reduce((a, g) => a + (g.strip?.remnant ? g.strip.kg : 0), 0));
  const scrapKg = r3(Math.max(0, barKg - piecesKg - remnantKg));
  return {
    rowId: b.rowId, rowLabel: b.rowLabel, offcut: b.offcut, barNo: b.barNo, lengthMm: b.lengthMm, widthMm: b.widthMm, thkMm: b.thkMm,
    segments, cuts: order.map((p) => ({ key: p.key, markNo: p.markNo, lengthMm: p.lengthMm })),
    endLeftMm, endRemnant, barKg, piecesKg, remnantKg, scrapKg, scrapPct: barKg > 0 ? r1((scrapKg / barKg) * 100) : 0,
  };
}

export interface NestOut {
  bars: BarPlan[];
  /** Bars taken per store row (including the open bars handed in). */
  taken: Map<number, number>;
  unplaced: { key: string; markNo: string; lengthMm: number; pcs: number }[];
}

const cloneBar = (b: BarPlan): BarPlan => ({ ...b, placed: b.placed.map((p) => ({ ...p })) });

/**
 * Place the pieces on bars: bars already open (handed in, e.g. the bar of another mark) first, then new bars of the
 * rows in the given order (bars per row never above its `bars`, less `taken`). Widest, then longest piece first.
 */
export function nestGroup(rows: StockBar[], items: NeedPiece[], s: RipSettings, open: BarPlan[] = [], taken: Map<number, number> = new Map()): NestOut {
  const bars = open.map(cloneBar);
  const used = new Map(taken);
  const unplaced = new Map<string, { key: string; markNo: string; lengthMm: number; pcs: number }>();
  const units = items.flatMap((p) => Array.from({ length: Math.max(0, Math.floor(p.pcs)) }, () => p)).sort((a, b) => b.widthMm - a.widthMm || b.lengthMm - a.lengthMm || a.markNo.localeCompare(b.markNo));
  for (const p of units) {
    let bar = bars.find((b) => fitsBar(b, p, s));
    if (!bar) {
      const row = rows.find((r) => (used.get(r.rowId) ?? 0) < r.bars && fitsBar({ rowId: r.rowId, rowLabel: r.label, offcut: r.offcut, barNo: 0, lengthMm: r.lengthMm, widthMm: r.widthMm, thkMm: r.thkMm, placed: [] }, p, s));
      if (row) {
        const n = (used.get(row.rowId) ?? 0) + 1;
        used.set(row.rowId, n);
        bar = { rowId: row.rowId, rowLabel: row.label, offcut: row.offcut, barNo: n, lengthMm: row.lengthMm, widthMm: row.widthMm, thkMm: row.thkMm, placed: [] };
        bars.push(bar);
      }
    }
    if (bar) bar.placed.push({ key: p.key, markNo: p.markNo, widthMm: p.widthMm, lengthMm: p.lengthMm });
    else {
      const k = `${p.key}|${p.lengthMm}`;
      const u = unplaced.get(k) ?? { key: p.key, markNo: p.markNo, lengthMm: p.lengthMm, pcs: 0 };
      u.pcs++;
      unplaced.set(k, u);
    }
  }
  return { bars, taken: used, unplaced: [...unplaced.values()] };
}

export interface PlanOption {
  key: string;
  label: string;
  rows: StockBar[];
  /** Open bars this option may fill first (e.g. the 150x10 bar already cut for other marks). */
  open?: BarPlan[];
}

export interface OptionEval {
  key: string;
  label: string;
  nest: NestOut;
  results: BarResult[];
  /** Bars newly opened by this option. */
  newBars: number;
  /** Scrap kg the option adds (bars it opens + what it adds on the open bars). */
  scrapKg: number;
  unplacedPcs: number;
}

/**
 * Evaluate the options for one group of pieces and pick: all pieces placed first, then least scrap kg (over every bar
 * the option touches, open bars included), then fewer new bars, then the option order.
 */
export function chooseOption(options: PlanOption[], items: NeedPiece[], s: RipSettings, isSection: (w: number, t: number) => boolean, taken: Map<number, number> = new Map()): { chosen: OptionEval | null; evals: OptionEval[] } {
  const evals = options.map((o) => {
    const nest = nestGroup(o.rows, items, s, o.open ?? [], taken);
    const results = nest.bars.filter((b) => b.placed.length).map((b) => barResult(b, s, isSection));
    // Scrap the option ADDS: the open bars' own scrap before these pieces is not counted against it.
    const before = (o.open ?? []).filter((b) => b.placed.length).reduce((a, b) => a + barResult(b, s, isSection).scrapKg, 0);
    return { key: o.key, label: o.label, nest, results, newBars: nest.bars.length - (o.open?.length ?? 0), scrapKg: r3(results.reduce((a, r) => a + r.scrapKg, 0) - before), unplacedPcs: nest.unplaced.reduce((a, u) => a + u.pcs, 0) };
  });
  const ranked = [...evals.entries()].sort(([ia, a], [ib, b]) => a.unplacedPcs - b.unplacedPcs || a.scrapKg - b.scrapKg || a.newBars - b.newBars || ia - ib);
  return { chosen: ranked.length ? ranked[0][1] : null, evals };
}

/** Plain words for a bar: "Bar 1 of store row #12 (150x10 × 5700): 4P-32 608 ×3 | rip 150→120: 4P-26 608 ×3 (strip 27 × 1830 scrap) | left 2034 → offcut store". */
export function barText(r: BarResult): string {
  const segs = r.segments.map((g) => {
    const ps = g.pieces.map((p) => `${p.markNo} ${p.lengthMm}${p.pcs > 1 ? ` ×${p.pcs}` : ''}`).join(' + ');
    if (!g.rip) return ps;
    return `rip ${r.widthMm}→${g.widthMm}: ${ps}${g.strip ? ` (strip ${g.strip.widthMm} × ${g.strip.lengthMm} = ${g.strip.kg} kg ${g.strip.remnant ? 'offcut store' : 'scrap'})` : ''}`;
  });
  const end = r.endLeftMm > 0 ? ` | left ${r.endLeftMm} mm → ${r.endRemnant ? 'offcut store' : 'scrap'}` : '';
  return `Bar ${r.barNo} of store row #${r.rowId} (${r.widthMm}x${r.thkMm} × ${r.lengthMm}): ${segs.join(' | ')}${end}`;
}
