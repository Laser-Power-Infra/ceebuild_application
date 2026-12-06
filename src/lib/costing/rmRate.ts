/**
 * Steel RM rate – current and quantity-aware (Puja 06-12-2026, "Steel rate logic" from the gate-sheet analysis).
 * All rates Rs/kg excluding GST, landed Dhulagarh, full-truck (10 MT+) basis. Pure – tests/rmRate.test.ts.
 *
 *  firmRate   latest firm row (PO / GRN / ACTUAL, or a QUOTE of a regular supplier or approved by Puja) for the size,
 *             else the family; a newer family PO / GRN beats an older size quote (preferPurchaseRate). Fresh when not
 *             older than RM_FIRM_MAX_DAYS.
 *  baseRate   fresh firm = "Firm"; stale firm = firm + (RM_INDEX of the family today − on the firm date), to 0.05 =
 *             "Provisional – index"; no index = the firm value, "Old rate – enquiry pending"; no firm row at all = the
 *             latest estimate (size, else family), "Estimate – no firm rate".
 *  steelLot   whole-costing steel kg -> slab (RM_LOT_SLAB_KG) -> adder (RM_LOT_EXTRA); a short cut-length line in a
 *             full-truck costing adds RM_LOT_EXTRA SHORT_CUT_LINE on that line only.
 * Size extras (RM_SIZE_EXTRA) apply only when the rate came from the family row (a size row already includes it).
 */
import { familyOf, preferPurchaseRate, type RateRow } from './calc';

export const FIRM_RATE_TYPES = ['PO', 'GRN', 'QUOTE', 'ACTUAL'] as const;
export const INDEX_FAMILIES = ['CHANNEL', 'ANGLE', 'FLAT', 'ROD'] as const;
export const REGULAR_SUPPLIERS_DEFAULT = ['Aanchal Ispat', 'Sanjay Steel'];
export const RM_FIRM_MAX_DAYS_DEFAULT = 30;
/** A QUOTE approved by Puja carries this in its source. */
export const PUJA_APPROVED_RE = /approved by puja/i;

const DAY = 86_400_000;
export const daysOld = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
const word = (s: string) => up(s).replace(/[^A-Z0-9 ]/g, '').split(' ')[0] ?? '';
export const round05 = (n: number) => Math.round(n * 20) / 20;
const ddmm = (ymd: string) => `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}`;

/** Supplier is one of the regulars ("Aanchal" = "Aanchal Ispat Pvt Ltd"): same first word. */
export function isRegularSupplier(supplier: string | null | undefined, regulars: string[]): boolean {
  const w = word(String(supplier ?? ''));
  return !!w && regulars.some((r) => word(r) === w);
}

export function isFirmRow(r: RateRow, regulars: string[]): boolean {
  const t = up(r.rateType);
  if (!(FIRM_RATE_TYPES as readonly string[]).includes(t)) return false;
  if (t === 'QUOTE') return isRegularSupplier(r.supplier, regulars) || PUJA_APPROVED_RE.test(r.source ?? '');
  return true;
}

const latest = (rows: RateRow[]) => [...rows].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : a.effectiveFrom > b.effectiveFrom ? -1 : b.id - a.id))[0] ?? null;
const rowsOf = (rates: RateRow[], kind: string, subject: string, date: string) => rates.filter((r) => r.kind === kind && up(r.subject) === up(subject) && r.effectiveFrom <= date);

export interface RmOpts {
  regulars: string[];
  /** RM_FIRM_MAX_DAYS on the date. */
  maxDays: number;
}

export interface FirmPick {
  row: RateRow;
  from: 'SIZE' | 'FAMILY';
  ageDays: number;
  fresh: boolean;
}

/** Size row first, else family; a newer family PO / GRN beats an older size quote. */
function sizeOrFamily(size: RateRow | null, fam: RateRow | null): { row: RateRow; from: 'SIZE' | 'FAMILY' } | null {
  if (size && fam && preferPurchaseRate(size, fam)) return { row: fam, from: 'FAMILY' };
  if (size) return { row: size, from: 'SIZE' };
  if (fam) return { row: fam, from: 'FAMILY' };
  return null;
}

/** Family of a section key, or the family itself when the key is one (ANGLE -> ANGLE). */
export const famOf = (key: string): string | null => familyOf(key) ?? ((INDEX_FAMILIES as readonly string[]).includes(up(key)) ? up(key) : null);

export function firmRate(rates: RateRow[], key: string, date: string, o: RmOpts): FirmPick | null {
  const fam = famOf(key) === up(key) ? null : famOf(key);
  const firm = (subj: string) => latest(rowsOf(rates, 'RM_RATE', subj, date).filter((r) => isFirmRow(r, o.regulars)));
  const p = sizeOrFamily(firm(key), fam ? firm(fam) : null);
  if (!p) return null;
  const ageDays = daysOld(p.row.effectiveFrom, date);
  return { ...p, ageDays, fresh: ageDays <= o.maxDays };
}

/** RM_INDEX of a family in force on a date (latest row on or before it). */
export function indexOn(rates: RateRow[], family: string, date: string): RateRow | null {
  return latest(rowsOf(rates, 'RM_INDEX', family, date));
}

export type RmBasis = 'FIRM' | 'PROVISIONAL' | 'OLD' | 'ESTIMATE';
export interface BaseRate {
  value: number;
  row: RateRow;
  from: 'SIZE' | 'FAMILY';
  basis: RmBasis;
  /** "Firm (PO 01-12)", "Provisional – index", "Old rate – enquiry pending", "Estimate – no firm rate". */
  label: string;
  /** green = firm, grey = provisional, amber = old / estimate. */
  tone: 'green' | 'grey' | 'amber';
  ageDays: number;
  /** Index move added to the firm value (provisional only). */
  indexMove: number | null;
  /** Index rows used (provisional only). */
  indexRows: RateRow[];
}

export function baseRate(rates: RateRow[], key: string, date: string, o: RmOpts): BaseRate | null {
  const f = firmRate(rates, key, date, o);
  if (!f) {
    const fam = famOf(key) === up(key) ? null : famOf(key);
    const any = (subj: string) => latest(rowsOf(rates, 'RM_RATE', subj, date));
    const p = sizeOrFamily(any(key), fam ? any(fam) : null);
    if (!p) return null;
    return { value: p.row.value, row: p.row, from: p.from, basis: 'ESTIMATE', label: 'Estimate – no firm rate (PO / GRN / regular quote)', tone: 'amber', ageDays: daysOld(p.row.effectiveFrom, date), indexMove: null, indexRows: [] };
  }
  const type = up(f.row.rateType);
  if (f.fresh) return { value: f.row.value, row: f.row, from: f.from, basis: 'FIRM', label: `Firm (${type === 'QUOTE' ? 'Quote' : type} ${ddmm(f.row.effectiveFrom)})`, tone: 'green', ageDays: f.ageDays, indexMove: null, indexRows: [] };
  const fam = famOf(key);
  const now = fam ? indexOn(rates, fam, date) : null;
  const then = fam ? indexOn(rates, fam, f.row.effectiveFrom) : null;
  if (now && then) {
    const move = Math.round((now.value - then.value) * 100) / 100;
    return {
      value: round05(f.row.value + move),
      row: f.row,
      from: f.from,
      basis: 'PROVISIONAL',
      label: `Provisional – index (firm ${f.row.value} of ${ddmm(f.row.effectiveFrom)} ${move >= 0 ? '+' : ''}${move})`,
      tone: 'grey',
      ageDays: f.ageDays,
      indexMove: move,
      indexRows: [now, then],
    };
  }
  return { value: f.row.value, row: f.row, from: f.from, basis: 'OLD', label: 'Old rate – enquiry pending', tone: 'amber', ageDays: f.ageDays, indexMove: null, indexRows: [] };
}

/**
 * Steel families whose firm rate is older than the limit (Control Tower RM_RATE_STALE, enquiry job): family base
 * rate and what is used instead (provisional by index / old rate).
 */
export function staleSteelFamilies(rates: RateRow[], date: string, o: RmOpts): { family: string; base: BaseRate }[] {
  const out: { family: string; base: BaseRate }[] = [];
  for (const f of INDEX_FAMILIES) {
    const b = baseRate(rates, f, date, o);
    if (b && b.basis !== 'FIRM' && b.ageDays > o.maxDays) out.push({ family: f, base: b });
  }
  return out;
}

// ------------------------------------------------------------------ quantity slab

export const LOT_SLABS = ['TRUCK_10MT', 'PART_5MT', 'SMALL_1MT'] as const;
export type LotSlab = (typeof LOT_SLABS)[number] | 'LOOSE';
export const LOT_SLAB_LABEL: Record<LotSlab, string> = { TRUCK_10MT: '10 MT+ (full truck)', PART_5MT: '5–10 MT', SMALL_1MT: '1–5 MT', LOOSE: 'under 1 MT' };

export interface SteelLot {
  totalKg: number;
  slab: LotSlab;
  /** Rs/kg added to every steel line (RM_LOT_EXTRA of the slab; null = not in the Costing Master, 0 used). */
  adder: number;
  missing: boolean;
  text: string;
}

/** Whole-costing steel kg (black, all sections, all sets) -> slab and adder. */
export function steelLot(totalKg: number, slabKg: Partial<Record<(typeof LOT_SLABS)[number], number>>, extra: Partial<Record<LotSlab, number>>): SteelLot {
  const slab: LotSlab = LOT_SLABS.find((s) => slabKg[s] !== undefined && totalKg >= slabKg[s]!) ?? 'LOOSE';
  const adder = extra[slab];
  const mt = Math.round(totalKg / 100) / 10;
  return {
    totalKg: Math.round(totalKg * 1000) / 1000,
    slab,
    adder: adder ?? 0,
    missing: adder === undefined,
    text: `Steel ${mt} MT → ${LOT_SLAB_LABEL[slab]} slab ${adder === undefined ? '– no RM_LOT_EXTRA in the Costing Master, +0' : `+${adder.toFixed(2)}/kg`}`,
  };
}

/**
 * Short cut-length line: in a full-truck costing, a section + length that is a cut length (not the standard bar) and
 * whose kg (all sets) is under the part-lot slab gets RM_LOT_EXTRA SHORT_CUT_LINE on that line only.
 */
export function shortCutExtra(slab: LotSlab, lineKg: number, cutLength: boolean, thresholdKg: number | undefined, extra: number | undefined): number {
  if (slab !== 'TRUCK_10MT' || !cutLength || thresholdKg === undefined || extra === undefined) return 0;
  return lineKg < thresholdKg ? extra : 0;
}
