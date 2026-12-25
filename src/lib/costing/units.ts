// Unit of quote vs unit of the enquiry (Puja 28-11-2026, costing screen fix 3). Pure functions
// (tests/costingUnits.test.ts).
//
// The offer value is always assessed in the enquiry's unit. When the price is in another unit (we cost
// per kg, the client asks per set) the rate is converted through the weight per unit:
//   rate per set = rate per kg x kg per set (from the BOM / the item's unit weight)
//   offer value  = qty in sets x rate per set
// Pairs among set / no. / kg / MT / metre. No conversion factor -> "unit mismatch – conversion missing"
// and the offer is blocked.

// SQM (Puja 01-12-2026, KESCo DTR fencing 7.08 / 7.09): costed per set (enclosure), quoted per sqm
// through the item's sqm per set (editable; 28.8 sqm per enclosure for KESCo):
//   rate per sqm = rate per set / sqm per set,  kg per sqm = kg per set / sqm per set.
export type QuoteUnit = 'KG' | 'MT' | 'SET' | 'NOS' | 'MTR' | 'SQM';

/** KG / MT / SET / NOS / MTR / SQM, or null when the unit is blank or not one of these. */
export function quoteUnit(u: string | null | undefined): QuoteUnit | null {
  const s = String(u ?? '').trim().toUpperCase().replace(/[.\s]/g, '');
  if (!s) return null;
  if (/^(SQM|SQMT|SQMTR|SQMTRS|SQMETRES?|SQMETERS?|M2|M²|SQUAREMETRES?|SQUAREMETERS?|SMT)$/.test(s)) return 'SQM';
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
export function kgPerUnit(unit: QuoteUnit, w: { kgPerSet?: number | null; kgPerNo?: number | null; kgPerMetre?: number | null; sqmPerSet?: number | null }): number | null {
  const pos = (n: number | null | undefined) => (n !== null && n !== undefined && Number.isFinite(n) && n > 0 ? n : null);
  if (unit === 'KG') return 1;
  if (unit === 'MT') return 1000;
  if (unit === 'SET') return pos(w.kgPerSet) ?? pos(w.kgPerNo);
  if (unit === 'NOS') return pos(w.kgPerNo) ?? pos(w.kgPerSet);
  if (unit === 'SQM') {
    const set = pos(w.kgPerSet) ?? pos(w.kgPerNo);
    const sqm = pos(w.sqmPerSet);
    return set && sqm ? set / sqm : null;
  }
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
  /** sqm per set (enclosure) of the item: needed for a SQM enquiry / quote. */
  sqmPerSet?: number | null;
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
const LABEL: Record<QuoteUnit, string> = { KG: 'kg', MT: 'MT', SET: 'set', NOS: 'no.', MTR: 'm', SQM: 'sqm' };

export function unitCheck(i: UnitCheckInput): UnitCheck {
  const eu = quoteUnit(i.enquiryUom);
  const qu = quoteUnit(i.quoteUom) ?? (String(i.quoteUom ?? '').trim() ? null : eu);
  const w = parseWeightPer(i.unitWeight);
  const weights = {
    kgPerSet: i.kgPerSet ?? (w && (w.per === 'SET' || w.per === null) ? w.kg : w && w.per === 'SQM' && i.sqmPerSet && i.sqmPerSet > 0 ? w.kg * i.sqmPerSet : null),
    kgPerNo: w && (w.per === 'NOS' || w.per === null) ? w.kg : null,
    kgPerMetre: w && w.per === 'MTR' ? w.kg : null,
    sqmPerSet: i.sqmPerSet ?? null,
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
    if (eu === 'SQM' && i.sqmPerSet && i.sqmPerSet > 0 && i.price > 0) working = `Rs ${fmt(r2(i.price * i.sqmPerSet))}/set ÷ ${fmtKg(i.sqmPerSet)} sqm/set = Rs ${fmt(i.price)}/sqm`;
    else if (eu && eu !== 'KG' && kE && i.price > 0) working = `${fmtKg(kE)} kg/${LABEL[eu]} x Rs ${fmt(r2(i.price / kE))}/kg = Rs ${fmt(i.price)}/${LABEL[eu]}`;
  } else if (!eu || !qu) {
    mismatch = `unit mismatch – conversion missing (${i.quoteUom || '?'} vs enquiry ${i.enquiryUom || '?'})`;
  } else if ((eu === 'SQM') !== (qu === 'SQM') && (eu === 'SET' || qu === 'SET' || eu === 'NOS' || qu === 'NOS') && i.sqmPerSet && i.sqmPerSet > 0) {
    // set <-> sqm directly through sqm per set (no weight needed).
    const s = i.sqmPerSet;
    rate = eu === 'SQM' ? r2(i.price / s) : r2(i.price * s);
    working = eu === 'SQM' ? `Rs ${fmt(i.price)}/${LABEL[qu]} ÷ ${fmtKg(s)} sqm/set = Rs ${fmt(rate)}/sqm` : `Rs ${fmt(i.price)}/sqm x ${fmtKg(s)} sqm/set = Rs ${fmt(rate)}/${LABEL[eu]}`;
  } else if ((eu === 'SET' || eu === 'NOS') && (qu === 'SET' || qu === 'NOS') && !(kE && kQ)) {
    // Set <-> no. without a weight (Minmoy 10-12-2026, CEE-000548 "Stay Set Complete" 68 NOS quoted per SET had no
    // total): one no. of a set item is one set, so the rate carries over 1:1.
    rate = i.price;
    working = `1 ${LABEL[eu]} = 1 ${LABEL[qu]}: Rs ${fmt(i.price)}/${LABEL[eu]}`;
  } else if (kE && kQ) {
    rate = r2((i.price / kQ) * kE);
    working = `Rs ${fmt(i.price)}/${LABEL[qu]}${qu === 'KG' ? '' : ` ÷ ${fmtKg(kQ)} kg/${LABEL[qu]} = Rs ${fmt(r2(i.price / kQ))}/kg`} x ${fmtKg(kE)} kg/${LABEL[eu]} = Rs ${fmt(rate)}/${LABEL[eu]}`;
  } else {
    mismatch =
      (eu === 'SQM' || qu === 'SQM') && !(i.sqmPerSet && i.sqmPerSet > 0)
        ? `unit mismatch – conversion missing (sqm per set not set on the item)`
        : `unit mismatch – conversion missing (price per ${LABEL[qu]}, enquiry in ${LABEL[eu]}: no kg per ${!kE ? LABEL[eu] : LABEL[qu]})`;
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
  /** sqm per set (enclosure) of the item: an enquiry per sqm is priced per set / sqm per set. */
  sqmPerSet?: number | null;
  /**
   * Nuts & bolts + bought-out selling value of all sets (after any discount). Puja 07-12-2026 (CEE-000545): an
   * item quoted per set / no. / m / sqm is supplied complete, so its rate carries these too (was structure only:
   * barbed wire, danger board, earthing pipe, bolts were left out); a kg / MT rate stays the structure rate.
   */
  otherSell?: number | null;
  /** The item's whole price (all sets, after discount): the fallback when the kg per unit is missing. */
  totalSell?: number | null;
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
  /** "unit mismatch – conversion missing (...)": only when there is nothing to price at all (blocked). */
  mismatch: string | null;
  /** Conversion missing but the item total is known: rate = item total / enquiry qty, shown as a warning (user 09-12-2026). */
  warning?: string | null;
  /** e.g. "20.168 kg/set x Rs 91.22/kg = Rs 1,839.72/set; 36 set x Rs 1,839.72 = Rs 66,229.92". */
  working: string | null;
  /** SQM enquiry: the rate per set (enclosure) the per-sqm rate comes from. */
  ratePerSet?: number | null;
}

/**
 * Unit of quote = unit of the enquiry (Puja 30-11). The costing is per kg; the offer rate is turned
 * into the enquiry's unit: kg as is, MT x 1000, set / no. x kg per set (BOM billable weight / sets),
 * metre x kg per metre (BOM billable weight / quantity in metres). No factor: item total / qty, with a warning.
 */
export function offerRate(i: OfferRateInput): OfferRate {
  const unit = quoteUnit(i.enquiryUom);
  const ratePerKg = r2(i.ratePerKg);
  const other = i.otherSell && i.otherSell > 0 ? i.otherSell : 0;
  const otherTxt = (v: number, lead: boolean) => (v > 0 ? `${lead ? ' + ' : ''}Rs ${fmt(v)} bolts / bought-out` : '');
  let kgPerUnit: number | null = null;
  let otherPerUnit = 0;
  let mismatch: string | null = null;
  if (!unit) mismatch = `unit mismatch – conversion missing (enquiry unit "${String(i.enquiryUom ?? '').trim() || 'blank'}" is not set / no. / kg / MT / m / sqm)`;
  else if (unit === 'SQM') {
    const s = i.sqmPerSet && i.sqmPerSet > 0 ? i.sqmPerSet : null;
    if (!s) mismatch = 'unit mismatch – conversion missing (enquiry in sqm: sqm per set not set on the item)';
    else if (i.sets > 0 && (i.billedWtKg > 0 || other > 0)) {
      const kgSet = i.billedWtKg > 0 ? r3(i.billedWtKg / i.sets) : 0;
      const steelSet = ratePerKg > 0 && kgSet > 0 ? r2(ratePerKg * kgSet) : 0;
      const otherSet = r2(other / i.sets);
      const perSet = r2(steelSet + otherSet);
      if (perSet > 0) {
        kgPerUnit = kgSet > 0 ? r3(i.billedWtKg / i.sets / s) : null;
        const rate = r2(perSet / s);
        const value = i.qty !== null ? r2(i.qty * rate) : null;
        const steelTxt = steelSet > 0 ? `${fmtKg(kgSet)} kg/set x Rs ${fmt(ratePerKg)}/kg${otherSet > 0 ? ` = Rs ${fmt(steelSet)}` : ''}` : '';
        const working = `${steelTxt}${otherTxt(otherSet, !!steelTxt)} = Rs ${fmt(perSet)}/set ÷ ${fmtKg(s)} sqm/set = Rs ${fmt(rate)}/sqm${value !== null ? `; ${fmt(i.qty!)} sqm x Rs ${fmt(rate)} = Rs ${fmt(value)}` : ''}`;
        return { unit, kgPerUnit, ratePerKg, rate, value, mismatch: null, working, ratePerSet: perSet };
      }
    } else mismatch = 'unit mismatch – conversion missing (enquiry in sqm: no kg per set – BOM set count or weight is blank)';
  } else if (unit === 'KG') kgPerUnit = 1;
  else if (unit === 'MT') kgPerUnit = 1000;
  else {
    // Set / no.: per set of the BOM; metre: per metre of the item quantity.
    const per = unit === 'SET' || unit === 'NOS' ? i.sets : i.qty;
    if (per !== null && per > 0 && (i.billedWtKg > 0 || other > 0)) {
      if (i.billedWtKg > 0) kgPerUnit = r3(i.billedWtKg / per);
      otherPerUnit = r2(other / per);
    } else if (unit === 'MTR') mismatch = 'unit mismatch – conversion missing (enquiry in m: no kg per m – quantity or BOM weight is blank)';
    else mismatch = `unit mismatch – conversion missing (enquiry in ${LABEL[unit]}: no kg per ${LABEL[unit]} – BOM set count or weight is blank)`;
  }
  if (mismatch) {
    // User 09-12-2026: a missing conversion is generic – not a block. Quote the item total in the enquiry unit
    // (total / enquiry qty; no qty = one lump) and show the mismatch as a warning.
    const parts = r2((ratePerKg > 0 && i.billedWtKg > 0 ? ratePerKg * i.billedWtKg : 0) + other);
    const total = i.totalSell && i.totalSell > parts ? r2(i.totalSell) : parts;
    if (total > 0) {
      const q = i.qty !== null && i.qty > 0 ? i.qty : null;
      const rate = q ? r2(total / q) : total;
      const value = q ? r2(q * rate) : total;
      const L = unit ? LABEL[unit] : String(i.enquiryUom ?? '').trim() || 'lot';
      const working = q ? `item total Rs ${fmt(total)} ÷ ${fmt(q)} ${L} = Rs ${fmt(rate)}/${L}` : `item total Rs ${fmt(total)} (lump)`;
      return { unit, kgPerUnit: null, ratePerKg, rate, value, mismatch: null, warning: mismatch, working };
    }
    // Nothing priced yet (no BOM weight / rates): still only a warning – Apply asks for a price.
    return { unit, kgPerUnit: null, ratePerKg, rate: null, value: null, mismatch: null, warning: mismatch, working: null };
  }
  const steel = kgPerUnit !== null && ratePerKg > 0 ? r2(ratePerKg * kgPerUnit) : null;
  const rate = mismatch ? null : steel === null && otherPerUnit === 0 ? null : r2((steel ?? 0) + otherPerUnit);
  const value = rate !== null && i.qty !== null ? r2(i.qty * rate) : null;
  const L = unit ? LABEL[unit] : '';
  const steelTxt = steel !== null ? `${fmtKg(kgPerUnit!)} kg/${L} x Rs ${fmt(ratePerKg)}/kg${otherPerUnit > 0 ? ` = Rs ${fmt(steel)}` : ''}` : '';
  const working =
    rate === null || unit === 'KG'
      ? null
      : `${steelTxt}${otherTxt(otherPerUnit, !!steelTxt)} = Rs ${fmt(rate)}/${L}${value !== null ? `; ${fmt(i.qty!)} ${L} x Rs ${fmt(rate)} = Rs ${fmt(value)}` : ''}`;
  return { unit, kgPerUnit, ratePerKg, rate, value, mismatch, working };
}

/**
 * Is the nuts & bolts / bought-out value of a costing already inside the rate on the item (25-12-2026, CEE-000550: the
 * offer printed 412.24 for 206.12)? Costings since 07-12-2026 give the complete rate, older ones the structure rate only:
 * rate x costed qty is compared with the item total and with the structure part, the nearer one decides.
 */
export function otherInRate(i: { rate: number | null; qty: number | null; sellTotal: number; other: number }): boolean {
  if (i.rate === null || i.qty === null || !(i.qty > 0) || !(i.other > 0)) return false;
  const v = i.rate * i.qty;
  return Math.abs(v - i.sellTotal) <= Math.abs(v - (i.sellTotal - i.other));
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

/** Rate per set (enclosure) -> rate per sqm, and back (sqm per set editable per item). Null without a factor. */
export function setRateToSqm(ratePerSet: number, sqmPerSet: number | null | undefined): number | null {
  return sqmPerSet && sqmPerSet > 0 ? r2(ratePerSet / sqmPerSet) : null;
}
export function sqmRateToSet(ratePerSqm: number, sqmPerSet: number | null | undefined): number | null {
  return sqmPerSet && sqmPerSet > 0 ? r2(ratePerSqm * sqmPerSet) : null;
}
/** Enclosures (sets) for a sqm quantity, rounded up (7,520 sqm / 28.8 = 262 sets). */
export function setsForSqm(sqm: number, sqmPerSet: number | null | undefined): number | null {
  return sqmPerSet && sqmPerSet > 0 && sqm > 0 ? Math.ceil(sqm / sqmPerSet - 1e-9) : null;
}
