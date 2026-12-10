// Rule 216 (Puja 10-12-2026: "I want the part drawing like the Lanarsy part drawing, same for all company part
// drawings."): what counts as a mark's part drawing. No imports – used by the mapping (client and server) and the
// per-mark sheets (src/lib/drawingmap/perMarkSheets.ts). Tests: tests/perMarkSheets.test.ts.
//  - Per-mark sheet = a file with a page of its own for the mark (page map – generated batches, the Lanarsy PO 112
//    annexure upload), a one-part file (part code drawing CB/PC/…) or a file of one mark.
//  - Combined / multi-mark drawing = a file linked to more than one mark with no page of its own for the mark (LCC PO
//    42008150: 109 marks on one "CB/CEE-000523/PD r0"): a REFERENCE only, never the mark's part drawing.

const norm = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();

export interface SheetFileFacts {
  /** Distinct upper-case marks listed on the file. */
  marks: string[];
  /** meta.pageMarks: page n = mark n; null = no page map. */
  pageMarks: string[] | null;
  /** One part on the file (meta.partModel – part code drawing CB/PC/…): one sheet for every mark it lists. */
  onePart: boolean;
  source: string | null;
}

/** Facts of a drawing_files row (marks text or list, meta, source, drawing no.). */
export function sheetFileFacts(f: { marks: string | string[] | null | undefined; meta?: unknown; source?: string | null; drawingNo?: string | null }): SheetFileFacts {
  const list = Array.isArray(f.marks) ? f.marks : String(f.marks ?? '').split(',');
  const marks = [...new Set(list.map(norm).filter(Boolean))];
  const meta = (f.meta ?? null) as { pageMarks?: unknown; partModel?: unknown } | null;
  const pm = Array.isArray(meta?.pageMarks) ? (meta!.pageMarks as unknown[]).map((x) => norm(String(x))).filter(Boolean) : null;
  return { marks, pageMarks: pm && pm.length ? pm : null, onePart: !!meta?.partModel || String(f.drawingNo ?? '').startsWith('CB/PC/'), source: f.source ?? null };
}

/**
 * A combined (multi-mark) drawing for `mark`: the file lists more than one mark and has no page of its own for the
 * mark (no page map, or – for an uploaded file – the mark not in it) and is not a one-part (part code) drawing. A
 * generated page-mapped batch is per-mark pages (a BOM mark finds its page through the approved-drawing mark).
 */
export function isCombinedFor(f: SheetFileFacts, mark?: string | null): boolean {
  if (f.marks.length <= 1 || f.onePart) return false;
  if (f.pageMarks) {
    if (!mark || f.pageMarks.includes(norm(mark))) return false;
    if (f.source === 'GENERATED') return false;
  }
  return true;
}

/** The mark has its own part sheet (a current drawing that is not a combined reference). */
export const hasOwnPartSheet = (cur: { combined?: boolean | null } | null | undefined): boolean => !!cur && !cur.combined;

/** "Reference: combined drawing CB/CEE-000523/PD r0". */
export const referenceLabel = (r: { drawingNo: string; revision: string | number | null }) => `Reference: combined drawing ${r.drawingNo}${r.revision != null && r.revision !== '' ? ` r${r.revision}` : ''}`;
