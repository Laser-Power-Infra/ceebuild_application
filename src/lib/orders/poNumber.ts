/**
 * PO number as booked (Puja 06-12-2026): PF25Y-00267 also comes as "PO NO-PF25Y-00267" (Tally vouchers / PO copies).
 * A leading "PO NO" / "P.O. No." / "PO Number" / "PO #" label is not part of the PO no.: it is dropped when an order
 * is booked, and the duplicate check compares the numbers without it, so both spellings land on one order.
 * A bare "PO-" (e.g. "PO-1234") is kept – it can be part of the client's number.
 */
const LABEL = /^\s*P\s*\.?\s*O\s*\.?\s*(?:N(?:O|UMBER)\s*\.?(?:\s*[-.:#/]+\s*|\s+)|\s*#\s*)/i;

/** "PO NO-PF25Y-00267" -> "PF25Y-00267"; anything else trimmed as it is. */
export function stripPoLabel(s: string | null | undefined): string {
  const t = String(s ?? '').trim();
  const out = t.replace(LABEL, '').trim();
  return out || t;
}

/** Comparison key: label dropped, upper case, letters and digits only. */
export const poNoKey = (s: string | null | undefined) => stripPoLabel(s).toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The same key in SQL for a column (Postgres regex; keep in step with LABEL). */
export const poNoKeySql = (col: string) =>
  `regexp_replace(regexp_replace(upper(coalesce(${col}, '')), '^\\s*P\\s*\\.?\\s*O\\s*\\.?\\s*(N(O|UMBER)\\s*\\.?(\\s*[-.:#/]+\\s*|\\s+)|\\s*#\\s*)', ''), '[^A-Z0-9]', '', 'g')`;
