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
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const fmtKg = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });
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
    // Quoted in the enquiry unit: the kg working is still shown beside it (kg/set x Rs/kg = Rs/set).
    if (eu && eu !== 'KG' && kE && i.price > 0) working = `${fmtKg(kE)} kg/${LABEL[eu]} x Rs ${fmt(r2(i.price / kE))}/kg = Rs ${fmt(i.price)}/${LABEL[eu]}`;
  } else if (!eu || !qu) {
    mismatch = `unit mismatch – conversion missing (${i.quoteUom || '?'} vs enquiry ${i.enquiryUom || '?'})`;
  } else if (kE && kQ) {
    rate = r2((i.price / kQ) * kE);
    working = `Rs ${fmt(i.price)}/${LABEL[qu]}${qu === 'KG' ? '' : ` ÷ ${fmtKg(kQ)} kg/${LABEL[qu]} = Rs ${fmt(r2(i.price / kQ))}/kg`} x ${fmtKg(kE)} kg/${LABEL[eu]} = Rs ${fmt(rate)}/${LABEL[eu]}`;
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
 * Rate per set from the BOM costing (Puja 30-11, CEE-000533): kg per set on the billing basis
 * (billable structure weight / sets, 3 decimals) x rate per kg, 2 decimals. 0 when either is not known.
 */
export function ratePerSet(ratePerKg: number, billedWtKg: number, sets: number): number {
  if (!(sets > 0) || !(billedWtKg > 0) || !(ratePerKg > 0)) return 0;
  return r2(r2(ratePerKg) * r3(billedWtKg / sets));
}

export interface OfferRateInput {
  /** The enquiry line's quantity and unit: the offer is always in this unit. */
  qty: number | null;
  enquiryUom: string | null | undefined;
  /** Final structure selling rate, Rs per kg on the billing basis (after any discount). */
  ratePerKg: number;
  /** Billable structure weight of all sets, kg. */
  billedWtKg: number;
  /** Sets the BOM is costed for (all structures added up). */
  sets: number;
}

export interface OfferRate {
  unit: QuoteUnit | null;
  /** kg in one enquiry unit (billing basis), null when it cannot be worked out. */
  kgPerUnit: number | null;
  ratePerKg: number;
  /** Rate in the enquiry unit = rate per kg x kg per unit. */
  rate: number | null;
  /** qty x rate. */
  value: number | null;
  /** "unit mismatch – conversion missing (...)": the offer is blocked. */
  mismatch: string | null;
  /** e.g. "20.168 kg/set x Rs 91.22/kg = Rs 1,839.72/set; 36 set x Rs 1,839.72 = Rs 66,229.92". */
  working: string | null;
}

/**
 * Unit of quote = unit of the enquiry (Puja 30-11). The costing is per kg; the offer rate is turned
 * into the enquiry's unit: kg as is, MT x 1000, set / no. x kg per set (BOM billable weight / sets),
 * metre x kg per metre (BOM billable weight / quantity in metres). No factor: conversion missing (blocked).
 */
export function offerRate(i: OfferRateInput): OfferRate {
  const unit = quoteUnit(i.enquiryUom);
  const ratePerKg = r2(i.ratePerKg);
  let kgPerUnit: number | null = null;
  let mismatch: string | null = null;
  if (!unit) mismatch = `unit mismatch – conversion missing (enquiry unit "${String(i.enquiryUom ?? '').trim() || 'blank'}" is not set / no. / kg / MT / m)`;
  else if (unit === 'KG') kgPerUnit = 1;
  else if (unit === 'MT') kgPerUnit = 1000;
  else if (unit === 'SET' || unit === 'NOS') {
    if (i.sets > 0 && i.billedWtKg > 0) kgPerUnit = r3(i.billedWtKg / i.sets);
    else mismatch = `unit mismatch – conversion missing (enquiry in ${LABEL[unit]}: no kg per ${LABEL[unit]} – BOM set count or weight is blank)`;
  } else if (i.qty !== null && i.qty > 0 && i.billedWtKg > 0) kgPerUnit = r3(i.billedWtKg / i.qty);
  else mismatch = 'unit mismatch – conversion missing (enquiry in m: no kg per m – quantity or BOM weight is blank)';
  const rate = kgPerUnit !== null && ratePerKg > 0 ? r2(ratePerKg * kgPerUnit) : null;
  const value = rate !== null && i.qty !== null ? r2(i.qty * rate) : null;
  const L = unit ? LABEL[unit] : '';
  const working =
    rate === null || unit === 'KG'
      ? null
      : `${fmtKg(kgPerUnit!)} kg/${L} x Rs ${fmt(ratePerKg)}/kg = Rs ${fmt(rate)}/${L}${value !== null ? `; ${fmt(i.qty!)} ${L} x Rs ${fmt(rate)} = Rs ${fmt(value)}` : ''}`;
  return { unit, kgPerUnit, ratePerKg, rate, value, mismatch, working };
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
