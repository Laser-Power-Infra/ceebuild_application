// Unit of quote vs unit of the enquiry (Puja 28-11-2026, costing screen fix 3). Pure functions
// (tests/costingUnits.test.ts).
//
// The offer value is always assessed in the enquiry's unit. When the price is in another unit (we cost
// per kg, the client asks per set) the rate is converted through the weight per unit:
//   rate per set = rate per kg x kg per set (from the BOM / the item's unit weight)
//   offer value  = qty in sets x rate per set
// Pairs among set / no. / kg / MT / metre. No conversion factor -> "unit mismatch – conversion missing"
// and the offer is blocked.

export type QuoteUnit = 'KG' | 'MT' | 'SET' | 'NOS' | 'MTR';

/** KG / MT / SET / NOS / MTR, or null when the unit is blank or not one of these. */
export function quoteUnit(u: string | null | undefined): QuoteUnit | null {
  const s = String(u ?? '').trim().toUpperCase().replace(/[.\s]/g, '');
  if (!s) return null;
  if (/^(KG|KGS|KILOGRAMS?)$/.test(s)) return 'KG';
  if (/^(MT|MTS|TON|TONS|TONNE|TONNES)$/.test(s)) return 'MT';
  if (/^(SET|SETS)$/.test(s)) return 'SET';
  if (/^(NO|NOS|NUMBERS?|PC|PCS|PIECES?|EA|EACH)$/.test(s)) return 'NOS';
  if (/^(M|MTR|MTRS|METRE|METRES|METER|METERS|RMT|RM)$/.test(s)) return 'MTR';
  return null;
}

export interface UnitWeight {
  /** kg per one unit of `per`. */
  kg: number;
  /** SET / NOS / MTR the weight is per; null = per piece (set / no.). */
  per: QuoteUnit | null;
}

/** "6.12 KG/Mtr" -> { kg: 6.12, per: 'MTR' }; "48 KG/SET" -> SET; "35300.997" -> per piece. */
export function parseWeightPer(v: string | null | undefined): UnitWeight | null {
  if (!v) return null;
  const m = String(v).match(/(\d+(?:\.\d+)?)\s*KGS?\s*(?:\/|PER)\s*([A-Z.]+)/i);
  if (m) {
    const kg = Number(m[1]);
    return kg > 0 ? { kg, per: quoteUnit(m[2]) } : null;
  }
  const t = String(v).trim();
  if (!/^\d+(\.\d+)?\s*(KGS?)?$/i.test(t)) return null;
  const kg = Number(t.replace(/[^0-9.]/g, ''));
  return kg > 0 ? { kg, per: null } : null;
}

/** kg in one unit, or null when the weight per that unit is not known. */
export function kgPerUnit(unit: QuoteUnit, w: { kgPerSet?: number | null; kgPerNo?: number | null; kgPerMetre?: number | null }): number | null {
  const pos = (n: number | null | undefined) => (n !== null && n !== undefined && Number.isFinite(n) && n > 0 ? n : null);
  if (unit === 'KG') return 1;
  if (unit === 'MT') return 1000;
  if (unit === 'SET') return pos(w.kgPerSet) ?? pos(w.kgPerNo);
  if (unit === 'NOS') return pos(w.kgPerNo) ?? pos(w.kgPerSet);
  return pos(w.kgPerMetre);
}

export interface UnitCheckInput {
  /** Enquiry / PO quantity and its unit (the client's unit). */
  qty: number | null;
  enquiryUom: string | null | undefined;
  /** Our price and the unit it is per (uom of quotation). Blank unit = the enquiry unit. */
  price: number | null;
  quoteUom: string | null | undefined;
  /** Weight per set from the BOM costing, kg (billing basis). */
  kgPerSet?: number | null;
  /** The item's unit weight as written ("6.12 KG/Mtr", "48 KG/SET", "68"). */
  unitWeight?: string | null;
}

export interface UnitCheck {
  enquiryUnit: QuoteUnit | null;
  quoteUnit: QuoteUnit | null;
  same: boolean;
  /** kg per enquiry unit and per quote unit (null = not known). */
  kgPerEnquiryUnit: number | null;
  kgPerQuoteUnit: number | null;
  /** The price in Rs/kg (null when the quote unit has no weight). */
  ratePerKg: number | null;
  /** The price converted to the client's unit. */
  rateInEnquiryUnit: number | null;
  /** qty x rate in the client's unit. */
  offerValue: number | null;
  /** "unit mismatch – conversion missing" (blocks the offer), else null. */
  mismatch: string | null;
  /** Working shown on the screen, e.g. "Rs 85.90/kg x 120.5 kg/set = Rs 10,351/set". */
  working: string | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const LABEL: Record<QuoteUnit, string> = { KG: 'kg', MT: 'MT', SET: 'set', NOS: 'no.', MTR: 'm' };

export function unitCheck(i: UnitCheckInput): UnitCheck {
  const eu = quoteUnit(i.enquiryUom);
  const qu = quoteUnit(i.quoteUom) ?? (String(i.quoteUom ?? '').trim() ? null : eu);
  const w = parseWeightPer(i.unitWeight);
  const weights = {
    kgPerSet: i.kgPerSet ?? (w && (w.per === 'SET' || w.per === null) ? w.kg : null),
    kgPerNo: w && (w.per === 'NOS' || w.per === null) ? w.kg : null,
    kgPerMetre: w && w.per === 'MTR' ? w.kg : null,
  };
  const kE = eu ? kgPerUnit(eu, weights) : null;
  const kQ = qu ? kgPerUnit(qu, weights) : null;
  const same = !!eu && !!qu && eu === qu;
  const ratePerKg = i.price !== null && kQ ? r2(i.price / kQ) : null;
  let rate: number | null = null;
  let mismatch: string | null = null;
  let working: string | null = null;
  if (i.price === null) {
    // Nothing priced yet: nothing to convert.
  } else if (same || (!eu && !qu)) {
    rate = i.price;
  } else if (!eu || !qu) {
    mismatch = `unit mismatch – conversion missing (${i.quoteUom || '?'} vs enquiry ${i.enquiryUom || '?'})`;
  } else if (kE && kQ) {
    rate = r2((i.price / kQ) * kE);
    working = `Rs ${fmt(i.price)}/${LABEL[qu]}${qu === 'KG' ? '' : ` ÷ ${fmt(kQ)} kg/${LABEL[qu]} = Rs ${fmt(r2(i.price / kQ))}/kg`} x ${fmt(kE)} kg/${LABEL[eu]} = Rs ${fmt(rate)}/${LABEL[eu]}`;
  } else {
    mismatch = `unit mismatch – conversion missing (price per ${LABEL[qu]}, enquiry in ${LABEL[eu]}: no kg per ${!kE ? LABEL[eu] : LABEL[qu]})`;
  }
  return {
    enquiryUnit: eu,
    quoteUnit: qu,
    same,
    kgPerEnquiryUnit: kE,
    kgPerQuoteUnit: kQ,
    ratePerKg,
    rateInEnquiryUnit: rate,
    offerValue: rate !== null && i.qty !== null ? r2(i.qty * rate) : null,
    mismatch,
    working,
  };
}

/**
 * VA % of a manually priced line: (offer rate - cost) / cost, both per kg. Null when either is not
 * known. `belowMin` when under the minimum VA %.
 */
export function manualVa(offerPerKg: number | null, costPerKg: number | null, minVaPct: number | null): { vaPct: number | null; belowMin: boolean } {
  if (offerPerKg === null || costPerKg === null || !(costPerKg > 0)) return { vaPct: null, belowMin: false };
  const vaPct = r2(((offerPerKg - costPerKg) / costPerKg) * 100);
  return { vaPct, belowMin: minVaPct !== null && vaPct < minVaPct - 1e-9 };
}
