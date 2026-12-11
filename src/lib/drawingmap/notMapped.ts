import { drawingKey, markKey, norm } from './mapping';
import { isBoughtOut } from '@/lib/bom/checks';
import { fabOverrideOf } from '@/lib/bom/fabOverride';
import { BOUGHT_OUT_PREFIXES, prefixOfMark } from '@/lib/assembly/core';

// "Not mapped" marks of the drawing validation (backlog 1.6, Puja 08/09-12-2026: "for the 213 'not mapped' items: list
// them by order and reason, auto-map wherever the drawing no. / sheet / mark matches, and give me the remaining list to
// tag manually") and the "own <utility> sheet awaited" count (backlog 1.5). Pure: the server loads the rows, this
// decides. Never guesses: one clear match = mapped, several = manual tagging with the candidates, none = manual.

// ------------------------------------------------------------------ bought-out

/**
 * Bought-out / junction-box / fastener line (BO-x bolts, JB-x boxes, Category "Bought-out"): no drawing needed. Same test
 * as the assembly drawings and the part-drawing job (src/lib/drawingmap/partDrawingsJob.ts isBoughtOutLine) plus the
 * BOM's Category column (src/lib/bom/checks.ts isBoughtOut). Threaded marks made here (stay rods, eye bolts) have a
 * section and weight and stay fabricated.
 */
export function isBoughtOutPiece(p: { markNo: string | null; section: string | null; totalWtKg: number | null; raw?: unknown }): boolean {
  // Rule 225: the Bought-out <-> Fabricated switch on the BOM row wins (JB-3 post made here = fabricated).
  const o = fabOverrideOf(p.raw);
  if (o) return o === 'BOUGHT_OUT';
  const pre = prefixOfMark(p.markNo);
  if (pre !== null && (BOUGHT_OUT_PREFIXES as readonly string[]).includes(pre)) return true;
  const raw = (p.raw && typeof p.raw === 'object' ? p.raw : {}) as Record<string, unknown>;
  if (isBoughtOut(raw)) return true;
  if (/BOUGHT|FASTENER|NUT|BOLT/i.test(String(raw.Category ?? raw.category ?? ''))) return true;
  return !p.section && !p.totalWtKg;
}

// ------------------------------------------------------------------ reason

export type NotMappedReason = 'BOUGHT_OUT' | 'NO_DRAWING_NO' | 'NOT_IN_LIBRARY' | 'MARK_NOT_ON_SHEET' | 'SHEET_NOT_ON_FILE' | 'PART_DRAWING';
export const NOT_MAPPED_REASONS: NotMappedReason[] = ['NO_DRAWING_NO', 'NOT_IN_LIBRARY', 'MARK_NOT_ON_SHEET', 'SHEET_NOT_ON_FILE', 'PART_DRAWING', 'BOUGHT_OUT'];

export const NOT_MAPPED_TEXT: Record<NotMappedReason, string> = {
  BOUGHT_OUT: 'bought-out – no drawing needed',
  NO_DRAWING_NO: 'no drawing no. on the BOM line',
  NOT_IN_LIBRARY: 'drawing not in the library',
  MARK_NOT_ON_SHEET: 'mark not found on the sheet',
  SHEET_NOT_ON_FILE: 'approved sheet not on file',
  PART_DRAWING: 'part drawing not generated yet',
};
export const NOT_MAPPED_FIX: Record<NotMappedReason, string> = {
  BOUGHT_OUT: 'nothing – supplied as listed',
  NO_DRAWING_NO: 'auto-map (MAP_UNMAPPED_1012), else tag the drawing no. (Fix line)',
  NOT_IN_LIBRARY: 'auto-map to the library row, else add the drawing to the Approved Drawing Library / Fix line',
  MARK_NOT_ON_SHEET: 'check the mark on the sheet: Fix line (mark / drawing no.) or add the line to the library',
  SHEET_NOT_ON_FILE: 'upload the approved sheet / chase the client (or set Approved via item)',
  PART_DRAWING: 'Generate the part drawing',
};

/** Why the approved side of a BOM line is missing (set by buildMapping). */
export type ApprovedMiss = 'NO_DRAWING_NO' | 'NOT_IN_LIBRARY' | 'MARK_NOT_ON_SHEET';

/**
 * Reason a mark is "not mapped" (null = mapped): bought-out first (no drawing needed), then the approved side (no drawing
 * no. / not in the library / mark not on the drawing / sheet not on file), then the part drawing.
 */
export function notMappedReason(x: { boughtOut: boolean; approvedMiss: ApprovedMiss | null | undefined; sheetOnFile: boolean; partDrawing: boolean }): NotMappedReason | null {
  if (x.boughtOut) return 'BOUGHT_OUT';
  if (x.approvedMiss) return x.approvedMiss;
  if (!x.sheetOnFile) return 'SHEET_NOT_ON_FILE';
  if (!x.partDrawing) return 'PART_DRAWING';
  return null;
}

/** Counts per reason (every reason present, 0 when none). */
export function reasonCounts(rows: { reason: NotMappedReason }[]): Record<NotMappedReason, number> {
  const out = Object.fromEntries(NOT_MAPPED_REASONS.map((r) => [r, 0])) as Record<NotMappedReason, number>;
  for (const r of rows) out[r.reason]++;
  return out;
}

/** "PO 112: no drawing no. on the BOM line 3 · drawing not in the library 2" – per order, reasons with a count only. */
export function byOrderText(rows: { order: string; reason: NotMappedReason }[]): { order: string; marks: number; text: string }[] {
  const by = new Map<string, { reason: NotMappedReason }[]>();
  for (const r of rows) by.set(r.order, [...(by.get(r.order) ?? []), r]);
  return [...by.entries()].map(([order, list]) => {
    const c = reasonCounts(list);
    return { order, marks: list.length, text: NOT_MAPPED_REASONS.filter((k) => c[k]).map((k) => `${NOT_MAPPED_TEXT[k]} ${c[k]}`).join(' · ') };
  });
}

// ------------------------------------------------------------------ own sheet awaited (1.5)

/** "own SBPDCL sheet awaited" – the utility of the approval (library row), else the order's utility, else "client". */
export const ownSheetLabel = (utility: string | null | undefined) => `own ${String(utility ?? '').trim() || 'client'} sheet awaited`;

/** Marks validated / to validate via an item sheet, per utility: count of marks and the drawings to chase. */
export function ownSheetCounts(rows: { ownSheet?: { drawingNo: string; utility: string | null } | null }[]): { label: string; marks: number; drawings: string[] }[] {
  const by = new Map<string, { label: string; marks: number; drawings: Map<string, string> }>();
  for (const r of rows) {
    if (!r.ownSheet) continue;
    const label = ownSheetLabel(r.ownSheet.utility);
    const x = by.get(label) ?? { label, marks: 0, drawings: new Map() };
    x.marks++;
    if (!x.drawings.has(drawingKey(r.ownSheet.drawingNo))) x.drawings.set(drawingKey(r.ownSheet.drawingNo), r.ownSheet.drawingNo);
    by.set(label, x);
  }
  return [...by.values()].map((x) => ({ label: x.label, marks: x.marks, drawings: [...x.drawings.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) })).sort((a, b) => b.marks - a.marks);
}

// ------------------------------------------------------------------ auto-map (rules only)

export type AutoMapRule = 'DRAWING_NO' | 'SHEET' | 'LIBRARY_LINE' | 'CAPTURED';
export const AUTO_MAP_RULE_TEXT: Record<AutoMapRule, string> = {
  DRAWING_NO: 'drawing no. on the line = library row (spelling / revision suffix)',
  SHEET: 'mark listed on an approved sheet / page of the order',
  LIBRARY_LINE: "mark + section + length on the line list of one of the order's library drawings",
  CAPTURED: 'mark read on a captured approved sheet (title block drawing no.)',
};

export interface AutoMapMark {
  /** Mark as on the drawing (without the drawing-no. prefix). */
  mark: string;
  /** Drawing no. now on the line (null = none). */
  drawingNo: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  reason: NotMappedReason;
  /** Drawing no. set by a person (Fix line): never replaced by a rule. */
  personFixed?: boolean;
}

export interface AutoMapLibRow {
  drawingNo: string;
  lines: { markNo: string | null; sectionKey: string | null; lengthMm: number | null }[];
}

export interface AutoMapCtx {
  /** Approved Drawing Library (APPROVED rows, latest revision per drawing no.). */
  library: AutoMapLibRow[];
  /** Client drawing nos. of the order (other BOM lines, approved files, approval register, item BOMs). */
  orderNos: string[];
  /** Approved sheets of the order / of the order's library drawings with the marks shown on them (marks + page map). */
  sheets: { drawingNo: string; marks: string[] }[];
  /** Captured approved sheets (stored drawing capture, no new AI read): drawing no. of the title block + marks read. */
  captured: { drawingNo: string; marks: string[] }[];
}

export type AutoMapResult =
  | { status: 'MAPPED'; drawingNo: string; rule: AutoMapRule; why: string }
  | { status: 'MANUAL'; candidates: string[]; why: string }
  | { status: 'SKIP'; why: string };

const distinct = (nos: string[]) => {
  const m = new Map<string, string>();
  for (const n of nos) if (drawingKey(n) && !m.has(drawingKey(n))) m.set(drawingKey(n), n);
  return [...m.values()];
};
const hasMark = (marks: string[], mark: string) => {
  const k = markKey(mark);
  return !!k && marks.some((m) => markKey(m) === k);
};
const REV_SUFFIX = /^(R|REV)?\d{1,2}$/;

/** Library rows a drawing no. written on a line may mean: same key + a revision suffix, or the line no. is the tail of the library no. */
export function libraryRowsFor(no: string, library: AutoMapLibRow[]): AutoMapLibRow[] {
  const k = drawingKey(no);
  if (k.length < 4) return [];
  return library.filter((d) => {
    const lk = drawingKey(d.drawingNo);
    if (!lk || lk === k) return false;
    if (k.startsWith(lk) && REV_SUFFIX.test(k.slice(lk.length))) return true;
    return k.length >= 5 && /\d/.test(k) && lk.endsWith(k);
  });
}

/**
 * Auto-map one not-mapped mark by rules only, in order (the first rule with a candidate decides): 1. drawing no. on the
 * line -> library row; 2. approved sheet / page of the order listing the mark; 3. the mark (+ section + length) on the
 * line list of one of the order's library drawings; 4. the mark read on a captured approved sheet. Exactly one library
 * drawing = MAPPED; several = MANUAL with the candidates; a drawing no. set by a person, a bought-out, a missing sheet or
 * part drawing = SKIP (another fix applies). A candidate is always an existing library row.
 */
export function autoMapMark(m: AutoMapMark, ctx: AutoMapCtx): AutoMapResult {
  if (m.reason === 'BOUGHT_OUT') return { status: 'SKIP', why: NOT_MAPPED_TEXT.BOUGHT_OUT };
  if (m.reason === 'SHEET_NOT_ON_FILE' || m.reason === 'PART_DRAWING') return { status: 'SKIP', why: `${NOT_MAPPED_TEXT[m.reason]} – ${NOT_MAPPED_FIX[m.reason]}` };
  if (m.personFixed) return { status: 'MANUAL', candidates: [], why: 'drawing no. set by a person (Fix line) – never replaced by a rule' };
  if (!norm(m.mark)) return { status: 'MANUAL', candidates: [], why: 'no mark on the line' };
  const libByKey = new Map(ctx.library.map((d) => [drawingKey(d.drawingNo), d]));
  const carries = (d: AutoMapLibRow) => d.lines.length === 0 || hasMark(d.lines.map((l) => l.markNo ?? ''), m.mark) || ctx.sheets.some((s) => drawingKey(s.drawingNo) === drawingKey(d.drawingNo) && hasMark(s.marks, m.mark));
  const decide = (rule: AutoMapRule, nos: string[], what: string): AutoMapResult | null => {
    const c = distinct(nos).filter((n) => libByKey.has(drawingKey(n))).map((n) => libByKey.get(drawingKey(n))!.drawingNo);
    if (!c.length) return null;
    if (c.length === 1) return { status: 'MAPPED', drawingNo: c[0], rule, why: `${AUTO_MAP_RULE_TEXT[rule]}: ${what}` };
    return { status: 'MANUAL', candidates: c, why: `${c.length} library drawings match (${AUTO_MAP_RULE_TEXT[rule]}) – tag manually` };
  };

  // 1. drawing no. on the line -> library row (the line names a drawing the library spells differently).
  // A drawing no. written on the line is never replaced by another drawing: only its library spelling is taken.
  if (m.drawingNo && m.reason === 'NOT_IN_LIBRARY') {
    const r = decide('DRAWING_NO', libraryRowsFor(m.drawingNo, ctx.library).filter(carries).map((d) => d.drawingNo), `${m.drawingNo} → library`);
    return r ?? { status: 'MANUAL', candidates: [], why: `${m.drawingNo} is not in the Approved Drawing Library (no library no. matches it) – add the drawing to the library, or Fix line` };
  }
  // A line that names a drawing in the library keeps it (MARK_NOT_ON_SHEET): the mark / drawing is checked by a person.
  if (m.reason === 'MARK_NOT_ON_SHEET') return { status: 'MANUAL', candidates: m.drawingNo ? [m.drawingNo] : [], why: `mark ${m.mark} not on ${m.drawingNo ?? 'the drawing'} (line list or sheet) – check the mark / drawing no. (Fix line)` };

  const orderKeys = new Set(ctx.orderNos.map(drawingKey).filter(Boolean));
  // 2. sheet / page -> mark (sheets of the order or of the order's library drawings).
  const r2 = decide('SHEET', ctx.sheets.filter((s) => hasMark(s.marks, m.mark)).map((s) => s.drawingNo), `mark ${m.mark} on the sheet`);
  if (r2) return r2;
  // 3. mark + section + length on the line list of one of the order's library drawings.
  const same = (a: string | number | null, b: string | number | null) => a === null || b === null || a === b;
  const lines = ctx.library.filter((d) => orderKeys.has(drawingKey(d.drawingNo)) && d.lines.some((l) => markKey(l.markNo ?? '') === markKey(m.mark) && same(l.sectionKey, m.sectionKey) && same(l.lengthMm, m.lengthMm)));
  const r3 = decide('LIBRARY_LINE', lines.map((d) => d.drawingNo), `mark ${m.mark}${m.sectionKey ? ` ${m.sectionKey}` : ''}${m.lengthMm ? ` × ${m.lengthMm}` : ''}`);
  if (r3) return r3;
  // 4. mark read on a captured approved sheet (title block drawing no.).
  const r4 = decide('CAPTURED', ctx.captured.filter((c) => hasMark(c.marks, m.mark)).map((c) => c.drawingNo), `mark ${m.mark} on the captured sheet`);
  if (r4) return r4;
  return { status: 'MANUAL', candidates: [], why: `no approved sheet / library line / captured sheet of the order shows mark ${m.mark} – tag the drawing no. (Fix line)` };
}

/** Marks of a stored drawing capture by drawing no.: title-block reading per page, else the capture header, else the file's no. */
export function capturedMarks(
  file: { drawingNo: string | null },
  capture: { header?: { drawingNo?: { value?: unknown } | null } | null; members?: { mark?: string | null; page?: number | null }[] | null } | null,
  title: { pages?: { page: number; drawingNo: string | null }[] | null } | null,
): { drawingNo: string; marks: string[] }[] {
  const members = (capture?.members ?? []).filter((x) => norm(x.mark));
  if (!members.length) return [];
  const pageNo = new Map((title?.pages ?? []).filter((p) => p.drawingNo).map((p) => [p.page, String(p.drawingNo)]));
  const header = typeof capture?.header?.drawingNo?.value === 'string' ? (capture.header.drawingNo.value as string) : null;
  const by = new Map<string, { drawingNo: string; marks: Set<string> }>();
  for (const x of members) {
    const no = (x.page ? pageNo.get(x.page) : undefined) ?? (pageNo.size ? undefined : (header ?? file.drawingNo ?? undefined));
    if (!no || !drawingKey(no)) continue;
    const e = by.get(drawingKey(no)) ?? { drawingNo: no, marks: new Set<string>() };
    e.marks.add(norm(x.mark));
    by.set(drawingKey(no), e);
  }
  return [...by.values()].map((e) => ({ drawingNo: e.drawingNo, marks: [...e.marks] }));
}
