// Order-wise proportional booking of a bar card (backlog 3.4(d), Puja 09-12-2026). Pure, tests in tests/stageScrap.test.ts.
//
// The bars used on a cutting entry of a bar card (one section × bar length, pieces of several order · marks cut from the
// same bars) are split across the order · marks cut from them in proportion to pcs × cut length. Every figure of the card
// (bars, input kg, pieces kg out, offcut kg back to stock, kerf / end loss, rejected kg, scrap) is split the same way, and
// the shares always add up to the card exactly (largest remainder at 3 decimals).
//
// Card input kg  = bars used × bar length × kg/m
// Pieces kg out  = Σ good pcs × cut length × kg/m
// Rejected kg    = Σ rejected pcs × cut length × kg/m (booked to the mark that had them)
// Offcut kg      = bars used × the card pattern's offcut per bar (ends ≥ the minimum usable offcut) – back to stock, never scrap
// Kerf / end loss = input − out − rejected − offcut (never below 0)
// Scrap          = kerf / end loss + rejected kg

export interface BarCardLine {
  key: string;
  orderId: number;
  markNo: string;
  /** Good pieces cut on this save. */
  pcs: number;
  /** Rejected pieces of this mark on this save. */
  rejectedPcs?: number;
  lengthMm: number;
}

export interface BarCardIn {
  barsUsed: number;
  barLengthMm: number;
  kgPerM: number;
  /** Offcut (≥ minimum usable offcut) left per bar, from the card's cutting pattern. */
  offcutMmPerBar?: number;
  lines: BarCardLine[];
}

export interface BarShare {
  key: string;
  orderId: number;
  markNo: string;
  pcs: number;
  rejectedPcs: number;
  /** Share of the card (pcs × length incl. rejected pieces), 0..1. */
  share: number;
  bars: number;
  inputKg: number;
  outputKg: number;
  rejectedKg: number;
  offcutKg: number;
  endLossKg: number;
  scrapKg: number;
}

export interface BarCardTotals {
  bars: number;
  inputKg: number;
  outputKg: number;
  rejectedKg: number;
  offcutKg: number;
  endLossKg: number;
  scrapKg: number;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Split `total` (rounded to 3 decimals) by weights so the parts (3 decimals) add up to the total exactly
 * (largest remainder). All weights 0 = equal parts.
 */
export function splitExact(total: number, weights: number[]): number[] {
  if (!weights.length) return [];
  const units = Math.round(total * 1000);
  const w = weights.map((x) => (Number.isFinite(x) && x > 0 ? x : 0));
  const sum = w.reduce((a, b) => a + b, 0);
  const ws = sum > 0 ? w : w.map(() => 1);
  const wsum = sum > 0 ? sum : ws.length;
  const raw = ws.map((x) => (units * x) / wsum);
  const base = raw.map((x) => (units >= 0 ? Math.floor(x) : Math.ceil(x)));
  let left = units - base.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => ({ i, rem: Math.abs(x - base[i]) })).sort((a, b) => b.rem - a.rem || a.i - b.i);
  const step = left >= 0 ? 1 : -1;
  for (let k = 0; left !== 0 && order.length; k = (k + 1) % order.length) {
    base[order[k].i] += step;
    left -= step;
  }
  return base.map((u) => u / 1000);
}

/** Card totals of a cutting save (before the split). */
export function barCardTotals(c: BarCardIn): BarCardTotals {
  const kgm = Math.max(0, c.kgPerM || 0);
  const bars = Math.max(0, c.barsUsed || 0);
  const inputKg = r3((bars * Math.max(0, c.barLengthMm) * kgm) / 1000);
  const outputKg = r3(c.lines.reduce((t, l) => t + (Math.max(0, l.pcs) * l.lengthMm * kgm) / 1000, 0));
  const rejectedKg = r3(c.lines.reduce((t, l) => t + (Math.max(0, l.rejectedPcs ?? 0) * l.lengthMm * kgm) / 1000, 0));
  const room = Math.max(0, inputKg - outputKg - rejectedKg);
  const offcutKg = r3(Math.min(room, (bars * Math.max(0, c.offcutMmPerBar ?? 0) * kgm) / 1000));
  const endLossKg = r3(Math.max(0, inputKg - outputKg - rejectedKg - offcutKg));
  return { bars: r3(bars), inputKg, outputKg, rejectedKg, offcutKg, endLossKg, scrapKg: r3(endLossKg + rejectedKg) };
}

/**
 * Split a bar card's cutting save across its order · marks in proportion to pcs × cut length (rejected pieces count –
 * they took material from the same bars). Pieces kg and rejected kg are each mark's own; bars, input, offcut and
 * kerf / end loss are shared by proportion. Every column adds up to barCardTotals() exactly.
 */
export function splitBarCard(c: BarCardIn): { totals: BarCardTotals; shares: BarShare[] } {
  const totals = barCardTotals(c);
  const kgm = Math.max(0, c.kgPerM || 0);
  const weights = c.lines.map((l) => (Math.max(0, l.pcs) + Math.max(0, l.rejectedPcs ?? 0)) * Math.max(0, l.lengthMm));
  const wsum = weights.reduce((a, b) => a + b, 0);
  const bars = splitExact(totals.bars, weights);
  const input = splitExact(totals.inputKg, weights);
  const out = splitExact(totals.outputKg, c.lines.map((l) => Math.max(0, l.pcs) * l.lengthMm * kgm));
  const rej = splitExact(totals.rejectedKg, c.lines.map((l) => Math.max(0, l.rejectedPcs ?? 0) * l.lengthMm * kgm));
  const off = splitExact(totals.offcutKg, weights);
  const loss = splitExact(totals.endLossKg, weights);
  const shares = c.lines.map((l, i) => ({
    key: l.key,
    orderId: l.orderId,
    markNo: l.markNo,
    pcs: Math.max(0, l.pcs),
    rejectedPcs: Math.max(0, l.rejectedPcs ?? 0),
    share: wsum > 0 ? Math.round((weights[i] / wsum) * 1e6) / 1e6 : 1 / c.lines.length,
    bars: bars[i],
    inputKg: input[i],
    outputKg: out[i],
    rejectedKg: rej[i],
    offcutKg: off[i],
    endLossKg: loss[i],
    scrapKg: r3(loss[i] + rej[i]),
  }));
  return { totals, shares };
}

/** Offcut per bar (mm) from a card's cutting pattern: ends ≥ the minimum usable offcut, averaged over the bars. */
export function offcutPerBar(pattern: { bars: number; scrapMm: number }[], minOffcutMm: number): number {
  let bars = 0;
  let mm = 0;
  for (const p of pattern) {
    const b = Math.max(0, Number(p.bars) || 0);
    const s = Math.max(0, Number(p.scrapMm) || 0);
    bars += b;
    if (s >= minOffcutMm) mm += b * s;
  }
  return bars > 0 ? Math.round(mm / bars) : 0;
}

/**
 * Bars used when the entry does not give them: the card's planned bars × this entry's share of the card's planned
 * pcs × length (fraction, 3 decimals). Shown as "bars estimated from the card".
 */
export function estimateBars(cardBars: number, entryMm: number, cardPlannedMm: number): number {
  if (!(cardBars > 0) || !(cardPlannedMm > 0) || !(entryMm > 0)) return 0;
  return r3((cardBars * entryMm) / cardPlannedMm);
}

// ---------------------------------------------------------------- "Bar card → orders split" check

export type SplitField = keyof BarCardTotals;
export const SPLIT_FIELDS: SplitField[] = ['bars', 'inputKg', 'outputKg', 'rejectedKg', 'offcutKg', 'endLossKg', 'scrapKg'];
export const SPLIT_FIELD_LABEL: Record<SplitField, string> = { bars: 'Bars', inputKg: 'Input kg', outputKg: 'Pieces kg out', rejectedKg: 'Rejected kg', offcutKg: 'Offcut kg (to stock)', endLossKg: 'Kerf / end loss kg', scrapKg: 'Scrap kg' };

export interface SplitCheck {
  ok: boolean;
  diffs: { field: SplitField; card: number; orders: number; diff: number }[];
}

/** Do the order · mark rows of a card add up to the card? Tolerance 0.001 (rounding). */
export function checkCardSplit(card: Partial<BarCardTotals>, rows: Partial<BarCardTotals>[], tol = 0.001): SplitCheck {
  const diffs: SplitCheck['diffs'] = [];
  for (const f of SPLIT_FIELDS) {
    if (card[f] === undefined || card[f] === null) continue;
    const sum = r3(rows.reduce((t, r) => t + (Number(r[f]) || 0), 0));
    const d = r3(sum - Number(card[f]));
    if (Math.abs(d) > tol) diffs.push({ field: f, card: r3(Number(card[f])), orders: sum, diff: d });
  }
  return { ok: diffs.length === 0, diffs };
}
