/**
 * Mapping fix for unmapped / short-supply production entries (R93–R96, Puja 05-12-2026).
 * Pure rules: which entries need fixing, how an entry is matched (R95: open BOM lines incl. additional-supply
 * lots → stock reuse plan → instruction mails → short-supply mails; several = earliest due date), shortage
 * words in mails, and lines locked under the 02-12 rule (never re-mapped).
 */

export const MAP_FIX_USER = 'system:mapping-fix';

/** Cut piece vs BOM length: never shorter, at most this much longer (R95 "±0/+20 mm"). */
export const LEN_TOL_PLUS_MM = 20;

const INSTRUCTION = /verbal\s+instruction|as\s+per\s+(?:the\s+)?mail|puja\s*(?:mam|ma'?am|madam)|instruction\s+of/i;
const SHORTAGE = /short\s*supply|shortage|short\s*received|found\s*short/i;
const LOCKED = /^Old stock already cut 01-12-2026|locked,?\s+never re-mapped/i;

export interface EntryLike {
  id: number;
  mapStatus: string | null;
  orderId: number | null;
  manualMarkNo: string | null;
  remark: string | null;
  cardLineId: number | null;
}

/** Why an entry is in the fix list, or null (mapped on a card line / BOM, or locked). */
export function needsFix(e: EntryLike): string | null {
  if (isLocked(e.remark)) return null;
  if (e.mapStatus === 'MAPPED' || (e.cardLineId && e.mapStatus !== 'MANUAL')) return null;
  if (e.mapStatus === 'MANUAL') return 'To be mapped';
  if (!e.orderId || !e.manualMarkNo) return 'Order / mark empty';
  if ((e.remark ?? '').startsWith('Other (not planned)')) return 'Other (not planned)';
  if (INSTRUCTION.test(e.remark ?? '')) return 'Instruction in the remark';
  return null;
}

export const mentionsInstruction = (t: string | null | undefined) => INSTRUCTION.test(t ?? '');
export const mentionsShortage = (t: string | null | undefined) => SHORTAGE.test(t ?? '');
export const isLocked = (t: string | null | undefined) => LOCKED.test(t ?? '');

/** Cut length fits a BOM length: equal or up to +20 mm longer (no negative tolerance). */
export function lengthFits(entryMm: number, bomMm: number, tolPlus = LEN_TOL_PLUS_MM): boolean {
  const d = entryMm - bomMm;
  return d >= 0 && d <= tolPlus;
}

/** A place an entry can be mapped to. */
export interface Candidate {
  /** a = open BOM line (incl. additional-supply lot line), b = stock reuse plan, c = HO instruction mail, d = short-supply mail */
  source: 'a' | 'b' | 'c' | 'd';
  orderId: number;
  poNumber: string;
  markNo: string;
  sectionKey: string;
  lengthMm: number;
  /** Pieces still to make on this line. */
  pending: number;
  /** Delivery due (yyyy-mm-dd) for the earliest-due rule; null = last. */
  due: string | null;
  bomLineId?: number | null;
  lotLineId?: number | null;
  /** BOM line id / plan row / mail id kept on the entry as the mapping source. */
  ref: string;
}

export interface MatchResult {
  kind: 'ONE' | 'MANY' | 'NONE';
  chosen: Candidate | null;
  others: Candidate[];
  note: string;
}

/**
 * R95: try the sources in order a → b → c → d and stop at the first source with a match.
 * Within a source: same section, length fits, pending ≥ entry pieces. Several = earliest due date.
 */
export function matchEntry(entry: { sectionKey: string | null; lengthMm: number | null; pcs: number }, cands: Candidate[]): MatchResult {
  if (!entry.sectionKey || !entry.lengthMm) return { kind: 'NONE', chosen: null, others: [], note: 'Section or cut length missing on the entry' };
  const sk = entry.sectionKey.toUpperCase();
  for (const src of ['a', 'b', 'c', 'd'] as const) {
    const hit = cands.filter((c) => c.source === src && c.sectionKey.toUpperCase() === sk && lengthFits(entry.lengthMm!, c.lengthMm) && c.pending >= entry.pcs);
    if (!hit.length) continue;
    const sorted = [...hit].sort((x, y) => (x.due ?? '9999') .localeCompare(y.due ?? '9999') || x.orderId - y.orderId || x.markNo.localeCompare(y.markNo));
    const label = { a: 'open BOM line', b: 'stock reuse plan', c: 'instruction mail', d: 'short-supply mail' }[src];
    if (sorted.length === 1) return { kind: 'ONE', chosen: sorted[0], others: [], note: `One match (${label})` };
    return { kind: 'MANY', chosen: sorted[0], others: sorted.slice(1), note: `${sorted.length} matches (${label}) – earliest due date taken` };
  }
  return { kind: 'NONE', chosen: null, others: [], note: 'No match – to Puja: which order / mark?' };
}

/** Additional-supply lot progress: pieces done of pieces short per line. */
export function lotProgress(lines: { qtyShort: number; done: number }[]): { short: number; done: number; pct: number } {
  const short = lines.reduce((s, l) => s + Math.max(0, l.qtyShort), 0);
  const done = lines.reduce((s, l) => s + Math.max(0, Math.min(l.done, l.qtyShort)), 0);
  return { short, done, pct: short ? Math.round((done / short) * 1000) / 10 : 0 };
}
