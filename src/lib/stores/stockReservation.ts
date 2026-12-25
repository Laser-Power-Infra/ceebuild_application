/**
 * Store stock reserved to an order (Puja 09-12-2026, KESCo N926Y-00023: Flat 40x5 × 6000 × 10 bars assigned through
 * /stock/assign vanished from Factory › Stock and were not netted off the RM indent). Pure and client-safe.
 *
 * Codes on rm_store_stock.reserved_indent_no:
 *  - IND-<order>-STOCK – assigned to the order by Puja (stock assign / open-stock allocation): the order's own bars.
 *  - IND-<order>-<n>   – kept for that indent when it was issued (store stock used by the indent plan).
 * A row reserved to one order is never picked for another.
 */

/**
 * Stock assigned to an ENQUIRY (Puja 25-12-2026, "hold mat lagana, assigned declare karke rakhna, assigned to enquiry
 * number"): free stock / offcut that a kept offer rate relies on is assigned to that docket until the offer validity
 * ends (released) or a PO comes (moved to the order). Code OFFER:<docket no.>; never Free, never "on hold".
 */
export const enquiryAssignCode = (docketNo: string) => `OFFER:${docketNo}`.slice(0, 60);
/** Docket no. of an OFFER:<docket> code; null for anything else. */
export function assignedEnquiryNo(code: string | null | undefined): string | null {
  const m = /^OFFER:(.+)$/i.exec(String(code ?? '').trim());
  return m ? m[1].trim() : null;
}
/** How a reserved store row is shown: "Assigned to enquiry CEE-…", "Assigned from store stock (approved)" or "Kept for indent …". */
export function reservationLabel(code: string | null | undefined): string {
  const enq = assignedEnquiryNo(code);
  if (enq) return `Assigned to enquiry ${enq} (till the offer validity)`;
  if (assignedOrderId(code)) return 'Assigned from store stock (approved)';
  return `Kept for indent ${code ?? ''}`.trim();
}

/** Reservation code of stock assigned to an order (approved stock assign / allocation). */
export const assignedIndentNo = (orderId: number) => `IND-${orderId}-STOCK`;

/** Order id of any reservation code IND-<order>-…; null = not reserved / unknown code. */
export function reservationOrderId(code: string | null | undefined): number | null {
  const n = Number(/^IND-(\d+)-/.exec(String(code ?? '').trim())?.[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Order id of an IND-<order>-STOCK code (assigned stock only); null for anything else. */
export function assignedOrderId(code: string | null | undefined): number | null {
  const m = /^IND-(\d+)-STOCK$/i.exec(String(code ?? '').trim());
  const n = Number(m?.[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** True when the row is reserved to this order (any IND-<order>-… code). */
export const reservedToOrder = (code: string | null | undefined, orderId: number) => reservationOrderId(code) === orderId;

/** True when the row is reserved to an order other than this one (never to be picked for it). */
export const reservedToOther = (code: string | null | undefined, orderId: number) => !!String(code ?? '').trim() && reservationOrderId(code) !== orderId;

export interface ReservableRow {
  id: number;
  reservedIndentNo: string | null;
}

/**
 * Store rows the RM indent of `orderId` may plan on, in the order they are used: `assigned` = the order's rows
 * IND-<order>-STOCK (Puja's approval: first, whatever the yield); `own` = rows kept for an earlier indent of the same
 * order (IND-<order>-<n>, e.g. a cancelled and re-made indent); `free` = unreserved rows. Rows reserved to another
 * order are never offered; the order's rows that are approved open-stock allocations (`allocatedIds` – their pieces
 * come off through fromStockForOrder) are left out so nothing is netted twice.
 */
export function rowsForIndent<R extends ReservableRow>(rows: R[], orderId: number, allocatedIds: Iterable<number> = []): { assigned: R[]; own: R[]; free: R[] } {
  const skip = new Set(allocatedIds);
  const assigned: R[] = [];
  const own: R[] = [];
  const free: R[] = [];
  for (const r of rows) {
    if (skip.has(r.id)) continue;
    if (!String(r.reservedIndentNo ?? '').trim()) free.push(r);
    else if (assignedOrderId(r.reservedIndentNo) === orderId) assigned.push(r);
    else if (reservedToOrder(r.reservedIndentNo, orderId)) own.push(r);
  }
  return { assigned, own, free };
}

/**
 * Open pieces of an order less what its already-assigned store bars of the section cover (first fit, longest piece
 * first, kerf between cuts, end allowance off each bar) – so assigning more stock never covers the same pieces twice.
 */
export function netOpenByBars(pieces: { len: number; open: number }[], bars: { lengthMm: number; qty: number }[], endAllowanceMm: number, kerfMm: number): { len: number; open: number }[] {
  const left = pieces.map((p) => ({ ...p })).sort((a, b) => b.len - a.len);
  for (const b of bars)
    for (let i = 0; i < b.qty; i++) {
      let rem = b.lengthMm - endAllowanceMm;
      let n = 0;
      for (const p of left)
        while (p.open > 0 && rem >= p.len + (n ? kerfMm : 0)) {
          rem -= p.len + (n ? kerfMm : 0);
          p.open--;
          n++;
        }
      if (!n) break; // nothing fits on this length – the other bars of the row are the same
    }
  return left;
}

/** Lot estimate of uncut steel on an order: accepted RM lots less cut kg (reserved store rows are listed apart, measured). */
export const uncutLotKg = (lotsKg: number, cutKg: number) => Math.max(0, (Number(lotsKg) || 0) - (Number(cutKg) || 0));
