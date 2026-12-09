// Drawing no. printed on client-facing documents (Puja 09-12-2026, "to avoid inspection issues"): wherever a mark /
// item line is printed on the offer, the order lines or the inspection call letter, the drawing no. is the CLIENT's
// (approved) drawing no. with OUR production / part drawing no. in brackets after it:
//   "EPC-PD-2023-HT-011 (CB/CEE-000532/PD-2)".
// Our drawing not made yet = the client's no. alone (ours is never invented); client's no. missing = ours alone.
// Only what is printed changes; nothing stored is touched. Pure: tests/drawingRef.test.ts.

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Our drawing no. of a mark: the production (part) drawing file no. + its sheet, "CB/CEE-000532/PD" sheet 2 ->
 * "CB/CEE-000532/PD-2". No sheet = the drawing no. alone; no drawing = null.
 */
export function ourDrawingNo(drawingNo: string | null | undefined, sheet?: string | number | null): string | null {
  const no = clean(drawingNo);
  if (!no) return null;
  const sh = clean(sheet === null || sheet === undefined ? '' : String(sheet));
  return sh ? `${no}-${sh}` : no;
}

/** Several drawings of ours behind one line (offer item with marks on two sheets): distinct, in order, comma separated. */
export function joinOurDrawingNos(nos: (string | null | undefined)[]): string | null {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of nos) {
    const c = clean(n);
    if (!c || seen.has(key(c))) continue;
    seen.add(key(c));
    out.push(c);
  }
  return out.length ? out.join(', ') : null;
}

/** Offer line drawing text (quotation page and offer PDF): "Drg: EPC-PD-2023-HT-011 (CB/CEE-000532/PD-2)"; null = none. */
export const offerDrawingText = (ref: string | null | undefined): string | null => (ref?.trim() ? `Drg: ${ref.trim()}` : null);

/**
 * The printed drawing no.: "client (ours)". Ours missing = client alone; client missing = ours alone; both missing = ''.
 * The same no. on both sides is printed once. `sep` is put before the bracket (' ' or '\n' for a narrow PDF cell).
 */
export function drawingRefLabel(client: string | null | undefined, ours: string | null | undefined, sep = ' '): string {
  const c = clean(client);
  const o = clean(ours);
  if (!c) return o;
  if (!o || key(o) === key(c)) return c;
  return `${c}${sep}(${o})`;
}
