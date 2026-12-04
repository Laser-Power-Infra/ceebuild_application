import { quoteUnit } from '@/lib/costing/units';

/**
 * Unit printed in the offer's UNIT OF QTN column (page + PDF). When the rate column shows the rate
 * converted into the enquiry unit (offer.rate, not "same"), the unit is the enquiry unit – never the
 * typed quote unit the price was entered in (CEE-000540: KG enquiry printed "Mtr"). Client-safe.
 */
export function offerUnitOfQtn(i: {
  uom?: string | null;
  uomOfQtn?: string | null;
  unitWtOfMemberKg?: unknown;
  offer?: { same: boolean; rate: number | null; mismatch: string | null } | null;
}): string {
  const converted = !!i.offer && !i.offer.mismatch && !i.offer.same && i.offer.rate !== null;
  if (converted && i.uom) return i.uom;
  return i.uomOfQtn || (typeof i.unitWtOfMemberKg === 'string' ? i.unitWtOfMemberKg : '') || i.uom || '-';
}

/**
 * Quote unit after the enquiry unit is edited (rule: the unit of quote equals the unit of the enquiry).
 * It follows the new enquiry unit when it was blank or the same unit as the old enquiry unit; a quote
 * unit deliberately different (price per kg for a set enquiry, with a conversion) is kept.
 * Returns undefined when the quote unit should stay as it is.
 */
export function quoteUnitAfterUomChange(oldUom: string | null | undefined, oldQuoteUom: string | null | undefined, newUom: string | null | undefined): string | null | undefined {
  const q = String(oldQuoteUom ?? '').trim();
  if (!q) return undefined; // blank quote unit already means "the enquiry unit"
  const oldE = quoteUnit(oldUom);
  const oldQ = quoteUnit(q) ?? quoteUnit(q.split(/[\s(]/)[0]); // "Mtr (note…)" -> MTR
  const followed = (oldE && oldQ && oldE === oldQ) || (!oldE && q.toUpperCase() === String(oldUom ?? '').trim().toUpperCase());
  if (!followed) return undefined;
  const n = String(newUom ?? '').trim();
  return n || null;
}
