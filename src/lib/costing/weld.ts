// Welding / fabrication content when the BOQ is incomplete (Puja 06-12-2026).
//  1. Every enquiry (docket) carries a welding basis: "Welded %" (by weight) and "Weld metres / joints per MT".
//     Given by the client = entered; else pre-filled from the client's usual ratio (per-client memory), else from
//     past orders of the same item type + client / state ("Assumed – from N past orders"), else the higher (safe)
//     slab of the Costing Master (WELD_BASIS SAFE_*).
//  2. The welded portion is costed apart from the plain portion: welding labour, consumables, grinding per weld-m
//     and the extra zinc pick-up of welded parts (Costing Master WELD_COST, ESTIMATE defaults – Puja edits them).
//  3. The offer prints an Assumptions clause and a variation rate per extra weld-m.
//  4. The approved BOM's welded % (lines of fabrication category WELDED) is compared with the basis; a difference
//     over WELD_BASIS REPRICE_TOL_PCT (5) is "Re-price" before order acceptance.
// Weld metres per BOM line are not in the BOM: the actual weld-m / MT cannot be recalculated ("–" with the reason).
// Pure functions (no I/O).

import { pickRate, type RateRow } from './calc';

export const WELD_COST_SUBJECTS = ['LABOUR_PER_M', 'CONSUMABLE_PER_M', 'GRINDING_PER_M', 'EXTRA_ZINC_PCT'] as const;
export const WELD_BASIS_SUBJECTS = ['SAFE_WELDED_PCT', 'SAFE_WELD_M_PER_MT', 'SAFE_JOINTS_PER_MT', 'REPRICE_TOL_PCT'] as const;

export type WeldSource = 'CLIENT' | 'ENTERED' | 'CLIENT_MEMORY' | 'HISTORY' | 'SAFE_SLAB' | 'BOM';

export interface WeldBasis {
  /** Welded share of the structure weight, %. */
  weldedPct: number;
  /** Weld metres per MT of welded steel; null = not known. */
  weldMPerMt: number | null;
  /** Weld joints per MT (information; the cost is per weld-m). */
  jointsPerMt: number | null;
  source: WeldSource;
  /** "Given by the client", "Assumed – from 4 past orders (same client)", … */
  label: string;
  /** Drawing / BOQ reference the basis was taken on. */
  drawingRef?: string | null;
}

export interface WeldHistoryRow {
  weldedPct: number;
  weldMPerMt: number | null;
  jointsPerMt?: number | null;
  sameClient: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export interface WeldSlab {
  weldedPct: number | null;
  weldMPerMt: number | null;
  jointsPerMt: number | null;
  repriceTolPct: number | null;
}

export function weldSlabOn(rates: RateRow[], date: string): WeldSlab {
  const v = (s: (typeof WELD_BASIS_SUBJECTS)[number]) => pickRate(rates, 'WELD_BASIS', s, date, false)?.value ?? null;
  return { weldedPct: v('SAFE_WELDED_PCT'), weldMPerMt: v('SAFE_WELD_M_PER_MT'), jointsPerMt: v('SAFE_JOINTS_PER_MT'), repriceTolPct: v('REPRICE_TOL_PCT') };
}

/**
 * The basis to pre-fill when the client gave none: the client's usual ratio, else the average of past orders of
 * the same item type (same client first, else same state), else the safe slab. A field missing from the chosen
 * source is taken from the slab. Null when nothing at all is known (slab not in the Costing Master).
 */
export function suggestWeldBasis(o: { clientMemory?: { weldedPct: number; weldMPerMt: number | null; jointsPerMt: number | null; partyName?: string | null } | null; history: WeldHistoryRow[]; slab: WeldSlab }): WeldBasis | null {
  const s = o.slab;
  if (o.clientMemory)
    return {
      weldedPct: o.clientMemory.weldedPct,
      weldMPerMt: o.clientMemory.weldMPerMt ?? s.weldMPerMt,
      jointsPerMt: o.clientMemory.jointsPerMt ?? s.jointsPerMt,
      source: 'CLIENT_MEMORY',
      label: `Client's usual ratio${o.clientMemory.partyName ? ` (${o.clientMemory.partyName})` : ''} – confirm`,
    };
  const same = o.history.filter((h) => h.sameClient);
  const pool = same.length ? same : o.history;
  if (pool.length) {
    const m = avg(pool.map((h) => h.weldMPerMt).filter((x): x is number => x !== null && x > 0));
    const j = avg(pool.map((h) => h.jointsPerMt ?? null).filter((x): x is number => x !== null && x > 0));
    return {
      weldedPct: r2(avg(pool.map((h) => h.weldedPct))!),
      weldMPerMt: m !== null ? r2(m) : s.weldMPerMt,
      jointsPerMt: j !== null ? r2(j) : s.jointsPerMt,
      source: 'HISTORY',
      label: `Assumed – from ${pool.length} past order${pool.length === 1 ? '' : 's'} (${same.length ? 'same client' : 'same state'})`,
    };
  }
  if (s.weldedPct === null) return null;
  return { weldedPct: s.weldedPct, weldMPerMt: s.weldMPerMt, jointsPerMt: s.jointsPerMt, source: 'SAFE_SLAB', label: 'Assumed – safe slab (no past orders)' };
}

/** Welded % of a BOM: black kg of structure lines of fabrication category WELDED / all structure black kg. */
export function bomWeldedPct(lines: { category: string; fabCat?: string | null; blackKg: number }[]): number | null {
  const st = lines.filter((l) => l.category === 'STRUCTURE' && l.blackKg > 0);
  const all = st.reduce((a, l) => a + l.blackKg, 0);
  if (!(all > 0)) return null;
  return r2((st.filter((l) => l.fabCat === 'WELDED').reduce((a, l) => a + l.blackKg, 0) / all) * 100);
}

export interface WeldRates {
  labourPerM: number | null;
  consumablePerM: number | null;
  grindingPerM: number | null;
  extraZincPct: number | null;
  /** ids of the rows used (costing ratesUsed). */
  rows: RateRow[];
}

export function weldRatesOn(rates: RateRow[], date: string): WeldRates {
  const rows: RateRow[] = [];
  const v = (s: (typeof WELD_COST_SUBJECTS)[number]) => {
    const r = pickRate(rates, 'WELD_COST', s, date, false);
    if (r) rows.push(r);
    return r ? r.value : null;
  };
  return { labourPerM: v('LABOUR_PER_M'), consumablePerM: v('CONSUMABLE_PER_M'), grindingPerM: v('GRINDING_PER_M'), extraZincPct: v('EXTRA_ZINC_PCT'), rows };
}

export const weldPerM = (w: WeldRates) => (w.labourPerM ?? 0) + (w.consumablePerM ?? 0) + (w.grindingPerM ?? 0);

/**
 * Extra cost of the welded portion of `blackKg` (Rs): weld-m = welded MT x weld-m per MT, x (labour + consumables
 * + grinding per m); galvanised: + welded kg x extra zinc pick-up % x zinc rate.
 */
export function weldCostOf(blackKg: number, basis: Pick<WeldBasis, 'weldedPct' | 'weldMPerMt'>, w: WeldRates, galvanised: boolean, zincRate: number) {
  const weldedKg = blackKg * (Math.max(0, Math.min(100, basis.weldedPct)) / 100);
  const weldM = (weldedKg / 1000) * (basis.weldMPerMt ?? 0);
  const labour = weldM * (w.labourPerM ?? 0);
  const consumable = weldM * (w.consumablePerM ?? 0);
  const grinding = weldM * (w.grindingPerM ?? 0);
  const extraZinc = galvanised ? weldedKg * ((w.extraZincPct ?? 0) / 100) * zincRate : 0;
  return { weldedKg, weldM, labour, consumable, grinding, extraZinc, total: labour + consumable + grinding + extraZinc };
}

/** Re-price flag: |actual BOM welded % − basis welded %| over the tolerance (percentage points). */
export function weldReprice(basisPct: number | null, actualPct: number | null, tolPct: number): { flag: boolean; diff: number | null; text: string | null } {
  if (basisPct === null || actualPct === null) return { flag: false, diff: null, text: null };
  const diff = r2(actualPct - basisPct);
  if (Math.abs(diff) <= tolPct + 1e-9) return { flag: false, diff, text: null };
  return { flag: true, diff, text: `Re-price – welded content ${actualPct}% in the BOM vs ${basisPct}% priced (${diff > 0 ? '+' : ''}${diff} points, limit ${tolPct})` };
}

/** The offer's Assumptions clause and the variation clause per extra weld-m. */
export function weldOfferTerms(b: Pick<WeldBasis, 'weldedPct' | 'weldMPerMt' | 'drawingRef'>, variationPerM: number | null): { label: string; text: string }[] {
  const m = b.weldMPerMt !== null && b.weldMPerMt > 0 ? ` / ${b.weldMPerMt} weld-m per MT` : '';
  const out = [
    {
      label: 'Assumptions :',
      text: `Price based on ${b.weldedPct}% welded content${m}${b.drawingRef ? ` and drawing ref ${b.drawingRef}` : ''}. Any change in welded content or design after BOQ / drawing approval will be re-priced.`,
    },
  ];
  if (variationPerM !== null && variationPerM > 0) out.push({ label: 'Variation (welding) :', text: `Each extra metre of weld over the basis above will be charged at Rs ${variationPerM.toFixed(2)} per weld-m.` });
  return out;
}
