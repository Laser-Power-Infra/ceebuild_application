/**
 * PO placed by mail (Puja 06-12-2026: Aanchal R-PO-138 and its amendment of 02-12-2026 were never in the app). Each
 * line of a mail PO (order, section, length, bars) is booked on the order's indent line it covers – any indent status
 * (Draft too), never a cancelled or legacy indent – or, when no line covers it, an extra indent line is made. Pure:
 * which line a mail-PO line lands on. The writes are in src/modules/purchase/server/mailPo.ts.
 */
import { steppedLength } from '@/lib/rm/supplyLength';

export interface MailPoCandidate {
  id: number;
  indentNo: string;
  indentStatus: string;
  sectionKey: string;
  barLengthMm: number;
  lineType: string;
  bars: number;
  bufferBars: number;
  orderedBars: number | null;
  orderRef: string | null;
  forMark: string | null;
}

export interface MailPoLineIn {
  sectionKey: string;
  lengthMm: number;
  bars: number;
  forMark?: string | null;
}

export type MailPoMatch =
  | { kind: 'ALREADY'; line: MailPoCandidate; note: string }
  | { kind: 'MATCH'; line: MailPoCandidate; how: 'EXACT' | 'STEP'; note: string }
  | { kind: 'CONFLICT'; line: MailPoCandidate; note: string }
  | { kind: 'NEW'; note: string };

const norm = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Same PO no. (letters / digits only, case ignored): "R-PO-138" = "RPO138". */
export const samePoNo = (a: string | null | undefined, b: string | null | undefined) => !!norm(a) && norm(a) === norm(b);

/** Indent statuses a mail PO can be booked on (Draft included: Puja's "to order" counts Draft indents). */
export const MAIL_PO_INDENT_STATUSES = ['ISSUED', 'DRAFT'] as const;

/**
 * Line a mail-PO line belongs to: same section, the PO length = the line's length (EXACT) or the line's length rounded
 * up to the supplier step (STEP, e.g. 5496 ordered as 5500). Lines already on this PO = ALREADY (idempotent); lines on
 * ANOTHER PO are never taken over (CONFLICT, reported); a mark given on the PO line must match the line's mark.
 * Among several free lines: the mark first, then the bars nearest the PO bars, then the oldest line.
 */
export function matchMailPoLine(poNo: string, l: MailPoLineIn, cands: MailPoCandidate[], stepMm: number): MailPoMatch {
  const fits = cands.filter(
    (c) =>
      (MAIL_PO_INDENT_STATUSES as readonly string[]).includes(c.indentStatus) &&
      c.lineType !== 'STOCK' &&
      norm(c.sectionKey) === norm(l.sectionKey) &&
      (c.barLengthMm === l.lengthMm || steppedLength(c.barLengthMm, stepMm) === l.lengthMm) &&
      (!l.forMark || !c.forMark || norm(c.forMark) === norm(l.forMark)),
  );
  const mine = fits.find((c) => samePoNo(c.orderRef, poNo));
  if (mine) return { kind: 'ALREADY', line: mine, note: `already on ${poNo} (${mine.indentNo})` };
  const free = fits.filter((c) => !c.orderRef);
  if (!free.length) {
    if (fits.length) return { kind: 'CONFLICT', line: fits[0], note: `${fits[0].indentNo} line ${fits[0].barLengthMm} mm is already on PO ${fits[0].orderRef} – not taken over` };
    return { kind: 'NEW', note: 'no indent line of this section and length – an extra indent line is made' };
  }
  const want = (c: MailPoCandidate) => c.orderedBars ?? c.bars + c.bufferBars;
  const best = [...free].sort(
    (a, b) =>
      Number(!!l.forMark && norm(b.forMark) === norm(l.forMark)) - Number(!!l.forMark && norm(a.forMark) === norm(l.forMark)) ||
      Math.abs(want(a) - l.bars) - Math.abs(want(b) - l.bars) ||
      a.id - b.id,
  )[0];
  const how = best.barLengthMm === l.lengthMm ? 'EXACT' : 'STEP';
  return { kind: 'MATCH', line: best, how, note: `${best.indentNo} (${best.indentStatus}) line ${best.barLengthMm} mm × ${want(best)}${how === 'STEP' ? ` – supplier length ${l.lengthMm} mm (step ${stepMm} mm)` : ''}` };
}

/** Standard kg of bars: length × bars × kg/m (null when kg/m is not known). */
export const barsKg = (lengthMm: number, bars: number, kgPerM: number | null) => (kgPerM && kgPerM > 0 ? Math.round((lengthMm / 1000) * bars * kgPerM * 1000) / 1000 : null);

/** Note kept on the indent line: "Mail PO R-PO-138 dt 02-12-2026: 4700 mm × 84, tol +20/+30 mm". */
export function mailPoNote(o: { poNo: string; poDate: string; lengthMm: number; bars: number; tolText: string | null }): string {
  const d = o.poDate.split('-').reverse().join('-');
  return `Mail PO ${o.poNo} dt ${d}: ${o.lengthMm} mm × ${o.bars}${o.tolText ? `, tol ${o.tolText}` : ''}`.slice(0, 500);
}
