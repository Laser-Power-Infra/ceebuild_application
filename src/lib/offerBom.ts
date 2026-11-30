/**
 * Assembly / BOM at the offer stage (Puja, consolidated list 30-11-2026, P2): every structure item is
 * quoted on a BOM (library drawing, enquiry drawing / drawing capture, or typed), so the correct item
 * is quoted. A priced structure item with no BOM is flagged "Quoted without BOM – item not confirmed"
 * and blocks the offer freeze unless an Admin overrides it with a remark (logged).
 * Bought-out / traded items (bolts, wire, pipes, danger plates...) need no BOM.
 * Pure (no I/O): server, UI and tests (tests/quotedVsApproved.test.ts).
 */

import { offerHsn } from './po/hsn';
import { toNum } from './bom/parse';

export const QUOTED_WITHOUT_BOM = 'Quoted without BOM – item not confirmed';
/**
 * Puja 30-11 item 25: an estimate ("same item last quoted", incl. the kg <-> m conversion) has no
 * current RM rate, zinc / galvanising or freight. It is a grey reference only: the line is "Not costed –
 * BOM required", is never applied as the item price and blocks the offer (snapshot / freeze).
 */
export const NOT_COSTED_BOM_REQUIRED = 'Not costed – BOM required';

const SERVICE_RE = /\b(FREIGHT|TRANSPORT(ATION)?|CARTAGE|ERECTION|INSTALLATION|COMMISSIONING|SERVICES?|PACKING|FORWARDING|INSURANCE|LOADING|UNLOADING|INSPECTION\s+CHARGES?|TESTING\s+CHARGES?)\b/;

export type BomBasis = 'LIBRARY_DRAWING' | 'ENQUIRY_DRAWING' | 'DRAWING_CAPTURE' | 'MANUAL' | 'NONE';

export const BOM_BASIS_LABEL: Record<BomBasis, string> = {
  LIBRARY_DRAWING: 'Approved drawing (library)',
  ENQUIRY_DRAWING: 'Enquiry drawing',
  DRAWING_CAPTURE: 'Enquiry drawing / GTP (auto-capture)',
  MANUAL: 'Typed BOM',
  NONE: 'No BOM',
};

/**
 * A fabricated structure item (needs a BOM): HSN 7308 from the item / its name, and not marked as a
 * traded or not-our item. Bolts (7318), wire (7217 / 7312 / 7313), pipes (7306) and sign plates (8310)
 * are bought-out / sold as made and need no BOM.
 */
export function isStructureItem(i: { hsn?: string | null; ourItemName?: string | null; itemNameParty?: string | null; ourItemNot?: string | null }): boolean {
  const not = String(i.ourItemNot ?? '').trim().toUpperCase();
  if (not === 'TRADING' || not === 'NO') return false;
  // Service / charge lines (freight, erection, packing ...) are not items.
  if (SERVICE_RE.test(`${i.ourItemName ?? ''} ${i.itemNameParty ?? ''}`.toUpperCase())) return false;
  return offerHsn(i).replace(/\D/g, '').startsWith('7308');
}

/** Which BOM the price is based on. */
export function bomBasis(b: { source: string; drawingId: number | null } | null, fromCapture: boolean): BomBasis {
  if (!b) return 'NONE';
  if (fromCapture) return 'DRAWING_CAPTURE';
  if (b.source === 'APPROVED_DRAWING' || b.drawingId) return 'LIBRARY_DRAWING';
  if (b.source === 'ENQUIRY_DRAWING') return 'ENQUIRY_DRAWING';
  return 'MANUAL';
}

/** Weight per set (kg) of a BOM: structure lines in scope, GTP kg/m x length x qty per set. */
export function bomWtPerSet(
  lines: { category: string; scope: string; sectionKey: string | null; kgPerM: number | null; lengthMm: number | null; qtyPerSet: number | null; unitWtKg: number | null }[],
  kgm: Record<string, number>,
): number | null {
  let sum = 0;
  let any = false;
  for (const l of lines) {
    if (l.category !== 'STRUCTURE' || l.scope !== 'IN_SCOPE' || !l.qtyPerSet) continue;
    const k = (l.sectionKey ? kgm[l.sectionKey] : undefined) ?? l.kgPerM;
    const unit = k && l.lengthMm ? (k * l.lengthMm) / 1000 : l.unitWtKg;
    if (unit === null || unit === undefined) continue;
    sum += unit * l.qtyPerSet;
    any = true;
  }
  return any ? Math.round(sum * 1000) / 1000 : null;
}

/** The offer-freeze blocker of one item (null = fine): a priced structure item with no BOM / no structure lines. */
export function offerBomBlocker(i: { structure: boolean; price: string | null; bomLines: number | null }): string | null {
  if (!i.structure) return null;
  const p = toNum(i.price);
  if (p === null || p <= 0) return null;
  if (i.bomLines === null || i.bomLines === 0) return QUOTED_WITHOUT_BOM;
  return null;
}
