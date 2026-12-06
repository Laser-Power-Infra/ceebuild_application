// Document no. matching app <-> Tally (Puja 06-12-2026, "Tally invoice no. should have matched – sirf purchase ni sale?").
// The same bill is often written differently: "CB/26-27/045" in the app, "45" or "CB/045/26-27" in Tally; a supplier's
// "AS/123/26-27" on the GRN, "123" in Tally. Rule: the same no. as written (letters + digits) first; else the same
// number part without the financial year, with the same party (purchases) or within a few days (sales / scrap) and
// only when exactly one candidate fits. Pure.

/** Letters + digits, leading zeros dropped. */
export const normDocNo = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/^0+/, '').replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');

/** Number part of a document no. without the financial year ("AS/123/26-27" -> "123", "0045" -> "45"). */
export const billCore = (s: string | null | undefined) =>
  String(s ?? '')
    .toUpperCase()
    .replace(/\b(?:20)?\d{2}\s*[-/]\s*(?:20)?\d{2}\b/g, ' ')
    .replace(/[^0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((x) => x.replace(/^0+/, ''))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)[0] ?? '';

/** Supplier bill: same no. as written; or, for the same supplier, the same number part with at least 3 digits. */
export const sameBill = (a: string | null | undefined, b: string | null | undefined, samePartyKnown: boolean) => {
  const x = normDocNo(a);
  const y = normDocNo(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (!samePartyKnown) return false;
  const cx = billCore(a);
  return cx.length >= 3 && cx === billCore(b);
};

const apart = (a: string | null, b: string | null) => (a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000 : Infinity);

/**
 * Key of the Tally document for an app document: exact no. first; else the one unused candidate with the same number
 * part dated within `days`. null = not found.
 */
export function findDocKey(no: string | null | undefined, date: string | null, cands: { key: string; no: string | null; date: string | null }[], used: Set<string>, days = 7): { key: string; how: 'NO' | 'NUMBER_DATE' } | null {
  const n = normDocNo(no);
  if (!n) return null;
  const exact = cands.find((c) => !used.has(c.key) && normDocNo(c.no) === n);
  if (exact) return { key: exact.key, how: 'NO' };
  const core = billCore(no);
  if (!core) return null;
  const near = cands.filter((c) => !used.has(c.key) && billCore(c.no) === core && apart(date, c.date) <= days);
  return near.length === 1 ? { key: near[0].key, how: 'NUMBER_DATE' } : null;
}
