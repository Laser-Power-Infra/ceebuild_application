/**
 * Rule 63 (Puja 21-12-2026) – on Sales › Project purchase history (Laser), not a new page:
 *
 *  1. Price gap: Laser's project POs for the items Ceebuild makes (target items: stay sets, clamps, X-arms, transformer
 *     bed, gantry, T/F fencing). PO lines that are NOT a Ceebuild order (VRNO not mapped to an app order) = bought from
 *     the market; their rate (ORDER VALUE Rs Cr × 1e7 / NET ORD QTY, in the PO unit) against our cost of the same item
 *     type = Ceebuild's latest applied costing of an item of that type (cost total / billed kg, or / sets). No costing of
 *     that type = "No Ceebuild costing yet – cost from a BOM", never an estimate.
 *  2. GRN check: Laser POs that ARE Ceebuild orders – Laser's NET DI / GRN qty (PO detail, else Pending GRN vs DI) against
 *     what we sent (the order's dispatched kg: higher of app dispatches and Tally sales + pre-Tally dispatches), compared
 *     in kg only (KG / MT lines); other units are listed, not compared. Tolerance = recon_settings.qty_tol_pct.
 *
 * Pure rules, client-safe; tests: tests/laserPriceGap.test.ts. Data: src/modules/legacy/server/laserPriceGap.ts.
 */

export type GapCat = 'STAY' | 'CLAMP' | 'XARM' | 'TFBED' | 'GANTRY' | 'FENCING';

export interface GapCatSpec {
  key: GapCat;
  label: string;
  /** Item name words that put a line in this target (first matching target wins, in this order). */
  re: RegExp;
}

/** Target items (Puja 21-12-2026 "ye target krenge"), in match order: a stay clamp is a stay-set part, not a clamp. */
export const GAP_CATS: GapCatSpec[] = [
  { key: 'STAY', label: 'Stay sets', re: /\bSTAY\b/i },
  { key: 'XARM', label: 'X-arms / cross arms', re: /\bX[\s-]*ARM|CROSS[\s-]*ARM|V[\s-]*CROSS/i },
  { key: 'TFBED', label: 'Transformer bed', re: /(TRANSFORMER|T\s*\/\s*F|DTR)\s*(BED|PLINTH|MOUNTING\s+STRUCTURE)/i },
  { key: 'GANTRY', label: 'Gantry structures', re: /\bGANTRY/i },
  { key: 'FENCING', label: 'T/F fencing', re: /FENC/i },
  { key: 'CLAMP', label: 'Clamps', re: /\bCLAMP/i },
];

/** Not Ceebuild's make even when the name has a target word (insulated / aluminium / bought-out hardware, cable items). */
const NOT_OURS = /INSULAT|POLYMER|PORCELAIN|\bPG\b|P\.G\.|ALUMIN|\bAL\b|CABLE|CONDUCTOR|\bLUG|CONNECTOR|TERMINAL|SUSPENSION|TENSION\s+(CLAMP|STRING)|DEAD\s*END|ABC\b|\bLT\s+ACB|BREAKER|WIRE\b|TURN\s*BUCKLE\s+INSUL|CONCRETE|PCC|PSC|RCC/i;

/** Target of an item name, null = not a target item. */
export function gapCatOf(itemName: string | null | undefined): GapCat | null {
  const s = (itemName ?? '').trim();
  if (!s || NOT_OURS.test(s)) return null;
  return GAP_CATS.find((c) => c.re.test(s))?.key ?? null;
}

export const gapCatLabel = (k: GapCat) => GAP_CATS.find((c) => c.key === k)?.label ?? k;

export type UnitKind = 'KG' | 'PIECE' | 'OTHER';

/** Unit of a Laser PO line: KG (factor to kg: KG 1, MT 1000), PIECE (set / no. / pc), else OTHER (blank, m …). */
export function unitOf(uom: string | null | undefined): { kind: UnitKind; toKg: number; label: string } {
  const u = (uom ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (['KG', 'KGS', 'KILOGRAM', 'KILOGRAMS'].includes(u)) return { kind: 'KG', toKg: 1, label: 'kg' };
  if (['MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES'].includes(u)) return { kind: 'KG', toKg: 1000, label: 'MT' };
  if (['SET', 'SETS', 'NOS', 'NO', 'NUMBER', 'NUMBERS', 'PC', 'PCS', 'PIECE', 'PIECES', 'EA', 'EACH', 'UNIT', 'UNITS'].includes(u)) return { kind: 'PIECE', toKg: 0, label: u === 'SET' || u === 'SETS' ? 'set' : 'no.' };
  return { kind: 'OTHER', toKg: 0, label: u ? u.toLowerCase() : 'unit blank' };
}

/** Rs per PO unit from ORDER VALUE (Rs crore as exported) and the ordered qty; null when either is missing. */
export function rateOf(valueCr: number | null, qty: number | null): number | null {
  if (valueCr === null || qty === null || !(valueCr > 0) || !(qty > 0)) return null;
  return (valueCr * 1e7) / qty;
}

/** Our cost of one item type from an applied Ceebuild costing. */
export interface OurCost {
  cat: GapCat;
  /** Rs per billed kg (cost total / billed weight). */
  perKg: number | null;
  /** Rs per set / no. (cost total / sets). */
  perUnit: number | null;
  /** Billed kg per set – shown so a per-set rate can be judged against the item's size. */
  kgPerUnit: number | null;
  /** Where it comes from (docket, item, quote date). */
  source: string;
  quoteDate: string | null;
}

export interface GapLineIn {
  vrno: string;
  itemCode: string | null;
  itemName: string;
  uom: string | null;
  qty: number | null;
  valueCr: number | null;
  /** App order of the VRNO (Ceebuild order) – null = bought from the market. */
  orderId: number | null;
}

export interface GapLine extends GapLineIn {
  cat: GapCat;
  market: boolean;
  unit: ReturnType<typeof unitOf>;
  /** Laser's rate per PO unit (Rs). */
  rate: number | null;
  /** Laser's rate per kg (KG / MT lines). */
  ratePerKg: number | null;
  /** Our cost in the PO unit (Rs). */
  ourRate: number | null;
  /** Rs per PO unit Laser paid above our cost (negative = below our cost). */
  gapPerUnit: number | null;
  /** gapPerUnit × qty (Rs). */
  gapRs: number | null;
  gapPct: number | null;
  /** Why there is no comparison ('' when compared). */
  why: string;
}

/** One Laser PO line against our cost of its item type. */
export function compareLine(l: GapLineIn, cat: GapCat, cost: OurCost | null): GapLine {
  const unit = unitOf(l.uom);
  const rate = rateOf(l.valueCr, l.qty);
  const ratePerKg = rate !== null && unit.kind === 'KG' ? rate / unit.toKg : null;
  const base = { ...l, cat, market: l.orderId === null, unit, rate, ratePerKg };
  const none = (why: string): GapLine => ({ ...base, ourRate: null, gapPerUnit: null, gapRs: null, gapPct: null, why });
  if (rate === null) return none('no qty / value in Power BI');
  if (!cost) return none('No Ceebuild costing of this item type yet – cost from a BOM');
  let ourRate: number | null = null;
  if (unit.kind === 'KG') ourRate = cost.perKg !== null ? cost.perKg * unit.toKg : null;
  else if (unit.kind === 'PIECE') ourRate = cost.perUnit;
  if (ourRate === null || !(ourRate > 0))
    return none(unit.kind === 'OTHER' ? `unit ${unit.label} – not comparable` : unit.kind === 'KG' ? 'our costing has no kg basis' : 'our costing has no per-set basis');
  const gapPerUnit = rate - ourRate;
  return { ...base, ourRate, gapPerUnit, gapRs: gapPerUnit * (l.qty ?? 0), gapPct: (gapPerUnit / ourRate) * 100, why: '' };
}

/**
 * One line per VRNO + item: Power BI repeats a PO line with the unit blank – the row with a unit wins, else the first.
 */
export function dedupeLines<T extends { vrno: string; itemCode: string | null; itemName: string; uom: string | null }>(rows: T[]): T[] {
  const m = new Map<string, T>();
  for (const r of rows) {
    const k = `${r.vrno.toUpperCase().replace(/[^A-Z0-9]/g, '')}|${(r.itemCode || r.itemName).toUpperCase()}`;
    const o = m.get(k);
    if (!o || (!(o.uom ?? '').trim() && (r.uom ?? '').trim())) m.set(k, r);
  }
  return [...m.values()];
}

export interface GapCatTotal {
  cat: GapCat;
  label: string;
  marketLines: number;
  marketPos: number;
  marketValueRs: number;
  /** Market kg (KG / MT lines) and the value-weighted Rs/kg on them. */
  marketKg: number;
  marketRatePerKg: number | null;
  ceebuildLines: number;
  ceebuildValueRs: number;
  ceebuildRatePerKg: number | null;
  compared: number;
  gapRs: number;
  cost: OurCost | null;
}

export function totalsByCat(lines: GapLine[], costs: Map<GapCat, OurCost>): GapCatTotal[] {
  return GAP_CATS.map((c) => {
    const L = lines.filter((l) => l.cat === c.key);
    const mk = L.filter((l) => l.market);
    const cb = L.filter((l) => !l.market);
    const kgOf = (x: GapLine[]) => x.filter((l) => l.unit.kind === 'KG' && l.qty).reduce((s, l) => s + (l.qty ?? 0) * l.unit.toKg, 0);
    const kgVal = (x: GapLine[]) => x.filter((l) => l.unit.kind === 'KG' && l.qty).reduce((s, l) => s + (l.valueCr ?? 0) * 1e7, 0);
    const per = (x: GapLine[]) => (kgOf(x) > 0 ? kgVal(x) / kgOf(x) : null);
    const cmp = mk.filter((l) => l.gapRs !== null);
    return {
      cat: c.key,
      label: c.label,
      marketLines: mk.length,
      marketPos: new Set(mk.map((l) => l.vrno)).size,
      marketValueRs: mk.reduce((s, l) => s + (l.valueCr ?? 0) * 1e7, 0),
      marketKg: kgOf(mk),
      marketRatePerKg: per(mk),
      ceebuildLines: cb.length,
      ceebuildValueRs: cb.reduce((s, l) => s + (l.valueCr ?? 0) * 1e7, 0),
      ceebuildRatePerKg: per(cb),
      compared: cmp.length,
      gapRs: cmp.reduce((s, l) => s + (l.gapRs ?? 0), 0),
      cost: costs.get(c.key) ?? null,
    };
  });
}

// ------------------------------------------------------------------ GRN check

export interface GrnLineIn {
  vrno: string;
  itemName: string;
  uom: string | null;
  netDi: number | null;
  grnQty: number | null;
  /** Tab the GRN qty came from. */
  from: 'PO detail' | 'Pending GRN vs DI';
}

export interface GrnOrderIn {
  orderId: number;
  po: string;
  lines: GrnLineIn[];
  /** Our dispatched kg (ORDER_STATS disp_wt), Tally-invoiced kg and app dispatch kg. */
  sentKg: number | null;
  tallyKg: number | null;
  appKg: number | null;
}

export type GrnVerdict = 'OK' | 'GRN_SHORT' | 'GRN_EXCESS' | 'NOT_SENT' | 'NO_GRN_DATA' | 'NOT_KG';

export const GRN_VERDICT_LABEL: Record<GrnVerdict, string> = {
  OK: 'GRN = our dispatch',
  GRN_SHORT: 'Sent, GRN pending at Laser',
  GRN_EXCESS: 'Laser GRN more than our dispatch – check our dispatch / invoice entries',
  NOT_SENT: 'Nothing sent yet',
  NO_GRN_DATA: 'PO not in Power BI GRN tabs',
  NOT_KG: 'Laser PO not in kg – compare by hand',
};

export interface GrnOrderCheck extends GrnOrderIn {
  diKg: number;
  grnKg: number;
  otherUnitLines: number;
  diffKg: number | null;
  diffPct: number | null;
  verdict: GrnVerdict;
}

export function checkGrn(o: GrnOrderIn, tolPct: number): GrnOrderCheck {
  let diKg = 0;
  let grnKg = 0;
  let other = 0;
  let kgLines = 0;
  for (const l of o.lines) {
    const u = unitOf(l.uom);
    if (u.kind !== 'KG') {
      other++;
      continue;
    }
    kgLines++;
    diKg += (l.netDi ?? 0) * u.toKg;
    grnKg += (l.grnQty ?? 0) * u.toKg;
  }
  const sent = o.sentKg ?? 0;
  const base = { ...o, diKg, grnKg, otherUnitLines: other };
  if (!o.lines.length) return { ...base, diffKg: null, diffPct: null, verdict: 'NO_GRN_DATA' };
  if (!kgLines) return { ...base, diffKg: null, diffPct: null, verdict: 'NOT_KG' };
  const diffKg = grnKg - sent;
  const ref = Math.max(sent, grnKg);
  const diffPct = ref > 0 ? (diffKg / ref) * 100 : 0;
  let verdict: GrnVerdict;
  if (sent <= 0 && grnKg <= 0) verdict = 'NOT_SENT';
  else if (Math.abs(diffPct) <= tolPct) verdict = 'OK';
  else verdict = diffKg < 0 ? 'GRN_SHORT' : 'GRN_EXCESS';
  return { ...base, diffKg, diffPct, verdict };
}

/** Rs in lakh / crore for the page. */
export function fmtRs(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '–';
  const a = Math.abs(x);
  const s = x < 0 ? '-' : '';
  if (a >= 1e7) return `${s}Rs ${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${s}Rs ${(a / 1e5).toFixed(2)} L`;
  return `${s}Rs ${Math.round(a).toLocaleString('en-IN')}`;
}
