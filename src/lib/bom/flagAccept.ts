// BOM validation (Puja 10-12-2026, "BOM shows validation but nothing can be validated", UPCL NC26Y-00008 "Planning
// register 28-11-2026"): which BOM flags the validator (Satya / Office / Admin – capability bom.validate) may accept
// with a reason, the keys an acceptance is stored under (bom_flag_acceptances, one per order + kind + key), the
// "To validate this BOM" groups and the "✓ Correct BOM" rule. Pure: used by checkPieces, the BOM server and tests.
//
//  - SECTION          a section not in the approved GTP list, accepted for this order (all its rows).
//  - MARK_LENGTH      one mark with different lengths on purpose – key = mark + the lengths, so a new length flags again.
//  - FRACTIONAL_SETS  a row whose sets are not whole – key = mark + section + length + qty/set + sets + total qty, so
//                     any change to those numbers flags again.
//  - Blank qty and kg/m are never accepted: a quantity is never assumed, a typed kg/m never overrides the standard.
import type { CheckPiece, PieceFlags } from './checks';

export const ACCEPT_KINDS = ['SECTION', 'MARK_LENGTH', 'FRACTIONAL_SETS'] as const;
export type AcceptKind = (typeof ACCEPT_KINDS)[number];
export const isAcceptKind = (k: unknown): k is AcceptKind => typeof k === 'string' && (ACCEPT_KINDS as readonly string[]).includes(k);
export const ACCEPT_KIND_LABEL: Record<AcceptKind, string> = {
  SECTION: 'Section not in GTP – accepted for this order',
  MARK_LENGTH: 'Same mark, different length – on purpose',
  FRACTIONAL_SETS: 'Fractional sets – accepted',
};

export interface BomAcceptances {
  sections: ReadonlySet<string>;
  markLengths: ReadonlySet<string>;
  fractional: ReadonlySet<string>;
}
export const NO_ACCEPTANCES: BomAcceptances = { sections: new Set(), markLengths: new Set(), fractional: new Set() };

/** Active acceptance rows (kind + key) -> the sets checkPieces looks up. Unknown kinds are ignored. */
export function acceptancesFrom(rows: readonly { kind: string; itemKey: string }[]): BomAcceptances {
  const sections = new Set<string>();
  const markLengths = new Set<string>();
  const fractional = new Set<string>();
  for (const r of rows) {
    if (r.kind === 'SECTION') sections.add(r.itemKey);
    else if (r.kind === 'MARK_LENGTH') markLengths.add(r.itemKey);
    else if (r.kind === 'FRACTIONAL_SETS') fractional.add(r.itemKey);
  }
  return { sections, markLengths, fractional };
}

const num = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(Math.round(n * 1000) / 1000));
export const markKeyOf = (m: string | null | undefined) => (m ?? '').trim().toUpperCase();
export const sectionAcceptKey = (sectionKey: string | null | undefined) => (sectionKey ?? '').trim().toUpperCase();
export const markLengthAcceptKey = (mark: string | null | undefined, lengths: Iterable<number>) =>
  `${markKeyOf(mark)}@${[...new Set(lengths)].sort((a, b) => a - b).join(',')}`;
export const fractionalAcceptKey = (p: Pick<CheckPiece, 'markNo' | 'sectionKey' | 'lengthMm' | 'qtyPerSet' | 'sets' | 'totalQty'>) =>
  [markKeyOf(p.markNo), sectionAcceptKey(p.sectionKey), p.lengthMm ?? '', num(p.qtyPerSet), num(p.sets), num(p.totalQty)].join('|');

/** The fractional-sets working, in words, e.g. "Total qty 5 ÷ qty/set 2 = 2.5 sets (not a whole number)". */
export function fractionalText(p: Pick<CheckPiece, 'qtyPerSet' | 'sets' | 'totalQty'>): string {
  if (p.sets !== null && Math.abs(p.sets - Math.round(p.sets)) > 1e-6) {
    const tot = p.qtyPerSet !== null ? ` – qty/set ${num(p.qtyPerSet)} × sets ${num(p.sets)} = ${num(p.qtyPerSet * p.sets)} pcs` : '';
    return `Sets ${num(p.sets)} is not a whole number${tot}`;
  }
  if (p.totalQty !== null && p.qtyPerSet) return `Total qty ${num(p.totalQty)} ÷ qty/set ${num(p.qtyPerSet)} = ${num(p.totalQty / p.qtyPerSet)} sets (not a whole number)`;
  return 'Sets not a whole number';
}

/** Why a row has no quantity, in words the shop floor reads (blank qty is never accepted, only filled in). */
export function blankQtyText(p: Pick<CheckPiece, 'qtyPerSet' | 'sets'>): string {
  if (p.qtyPerSet !== null && p.sets === null) return `Qty/set ${num(p.qtyPerSet)} given but Sets and Total qty are blank – enter the sets or the total qty`;
  if (p.qtyPerSet === null && p.sets !== null) return `Sets ${num(p.sets)} given but Qty/set and Total qty are blank – enter the qty/set or the total qty`;
  if (p.qtyPerSet !== null && p.sets !== null) return `Total qty is blank (qty/set ${num(p.qtyPerSet)} × sets ${num(p.sets)}) – enter the total qty`;
  return 'Qty is blank – enter the sets or the total qty';
}

// ---- "To validate this BOM" groups

export interface FlagPiece extends CheckPiece {
  id: number;
  /** Section as written (label of the section group). */
  section?: string | null;
}
export interface SectionGroup {
  key: string;
  /** Section as written on the first row. */
  label: string;
  ids: number[];
  /** Blank section: cannot be accepted, the section is typed in. */
  blank: boolean;
  /** Raised now (true) or cleared by an acceptance (false). */
  open: boolean;
}
export interface MarkLengthGroup {
  key: string;
  mark: string;
  lengths: number[];
  ids: number[];
  open: boolean;
}
export interface FractionalGroup {
  key: string;
  text: string;
  ids: number[];
  open: boolean;
}
export interface FlagGroups {
  sections: SectionGroup[];
  markLengths: MarkLengthGroup[];
  fractional: FractionalGroup[];
  blankQty: number[];
  kgm: number[];
}

/**
 * Groups the flags of one BOM for the checklist: `raw` = checkPieces without acceptances (what is flagged at all),
 * `eff` = with them (what is still open). An item is accepted when raw flags it and eff does not.
 */
export function groupFlags(pieces: readonly FlagPiece[], raw: readonly PieceFlags[], eff: readonly PieceFlags[]): FlagGroups {
  const sections = new Map<string, SectionGroup>();
  const marks = new Map<string, MarkLengthGroup>();
  const fractional = new Map<string, FractionalGroup>();
  const blankQty: number[] = [];
  const kgm: number[] = [];
  const lengthsByMark = new Map<string, Set<number>>();
  for (const p of pieces) {
    const k = markKeyOf(p.markNo);
    if (!k || p.lengthMm === null) continue;
    if (!lengthsByMark.has(k)) lengthsByMark.set(k, new Set());
    lengthsByMark.get(k)!.add(p.lengthMm);
  }
  pieces.forEach((p, i) => {
    const r = raw[i];
    const e = eff[i];
    if (r.flagSection) {
      const key = sectionAcceptKey(p.sectionKey);
      const g = sections.get(key) ?? { key, label: p.section?.trim() || p.sectionKey || '', ids: [], blank: !key, open: false };
      g.ids.push(p.id);
      g.open = g.open || e.flagSection;
      sections.set(key, g);
    }
    if (r.flagMarkLength) {
      const lengths = [...(lengthsByMark.get(markKeyOf(p.markNo)) ?? [])].sort((a, b) => a - b);
      const key = markLengthAcceptKey(p.markNo, lengths);
      const g = marks.get(key) ?? { key, mark: p.markNo?.trim() ?? '', lengths, ids: [], open: false };
      g.ids.push(p.id);
      g.open = g.open || e.flagMarkLength;
      marks.set(key, g);
    }
    if (r.flagFractionalSets) {
      const key = fractionalAcceptKey(p);
      const g = fractional.get(key) ?? { key, text: fractionalText(p), ids: [], open: false };
      g.ids.push(p.id);
      g.open = g.open || e.flagFractionalSets;
      fractional.set(key, g);
    }
    if (e.flagBlankQty) blankQty.push(p.id);
    if (e.flagKgm) kgm.push(p.id);
  });
  const byLabel = <T extends { key: string }>(a: T, b: T) => a.key.localeCompare(b.key);
  return {
    sections: [...sections.values()].sort(byLabel),
    markLengths: [...marks.values()].sort(byLabel),
    fractional: [...fractional.values()].sort(byLabel),
    blankQty,
    kgm,
  };
}

/** An item the validator may accept now: open, of an acceptable kind, and (section) not blank. */
export function acceptableItem(groups: FlagGroups, kind: AcceptKind, key: string): { detail: string; rows: number } | null {
  if (kind === 'SECTION') {
    const g = groups.sections.find((x) => x.key === key);
    return g && g.open && !g.blank ? { detail: `Section ${g.label}${g.label.replace(/\s+/g, '').toUpperCase() === g.key ? '' : ` (${g.key})`} – ${g.ids.length} row(s), not in the approved GTP list`, rows: g.ids.length } : null;
  }
  if (kind === 'MARK_LENGTH') {
    const g = groups.markLengths.find((x) => x.key === key);
    return g && g.open ? { detail: `Mark ${g.mark}: lengths ${g.lengths.join(', ')} mm – ${g.ids.length} row(s)`, rows: g.ids.length } : null;
  }
  const g = groups.fractional.find((x) => x.key === key);
  return g && g.open ? { detail: `${g.key.split('|')[0] || '(no mark)'}: ${g.text} – ${g.ids.length} row(s)`, rows: g.ids.length } : null;
}

// ---- "✓ Correct BOM"

export interface OpenFlagCounts {
  /** Rows with any open flag (after acceptances). */
  rows: number;
  /** Rows with no quantity (never accepted, never overridden). */
  blankQty: number;
  /** Steel rows (section given) with no cut length – never accepted, never overridden (Puja 13-12-2026). */
  blankLength?: number;
}
export type ConfirmDecision = { ok: true; override: boolean } | { ok: false; error: string };

/**
 * Who may mark a BOM ✓ Correct: anyone with bom.validate once every flag is fixed or accepted with a reason; an Admin
 * (Management counts) with a note for anything else; nobody while a row has no quantity (never assumed).
 */
export function confirmBomDecision(o: { open: OpenFlagCounts; admin: boolean; note: string }): ConfirmDecision {
  // Puja 13-12-2026: a steel row without a cut length is never confirmed either (no assumed length).
  if ((o.open.blankLength ?? 0) > 0)
    return { ok: false, error: `${o.open.blankLength} steel row(s) have no cut length. Enter the length on the BOM tab – a length is never assumed, not even with an Admin override.` };
  if (o.open.blankQty > 0)
    return {
      ok: false,
      error: `${o.open.blankQty} row(s) have no quantity (Sets / Total qty blank). Enter the sets or the total qty on the BOM tab (0 if the row is not supplied) – a quantity is never assumed, not even with an Admin override.`,
    };
  if (o.open.rows === 0) return { ok: true, override: false };
  if (!o.admin)
    return { ok: false, error: `${o.open.rows} row(s) still have issues. Fix them, or accept them with a reason under "To validate this BOM" on the BOM tab; anything else needs an Admin override.` };
  if (!o.note.trim()) return { ok: false, error: `${o.open.rows} row(s) still have issues. Add a note explaining the override.` };
  return { ok: true, override: true };
}
