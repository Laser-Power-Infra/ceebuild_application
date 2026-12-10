import { drawingKey, norm, parseDrawingFileName } from './mapping';
import { normRevision } from './titleLink';
import { splitMark } from '@/lib/planning/jobSteps';
import { prefixOfMark } from '@/lib/assembly/core';

// Client-approved drawing of a BOM line / mark (Puja 10-12-2026, UPCL NC26Y-00008: "I see the production drawings
// attached, however the approved drawings appear to be missing"). Pure: the server loads the rows, this decides.
//
// Linking rule, in order:
//   1. LINE      the approved drawing no. stored on the line (raw.approvedDrawingNo, else the Fix-line / BOM Drawing
//                column, else the drawing prefix of the mark) – never one of OUR drawing nos. (CB/<docket>/PD-n, part /
//                assembly / AD drawings): the production drawing stays the production reference only;
//   2. ASSEMBLY  the approved sheet the mark's assembly (prefix) views are tagged on (src/lib/assembly) – one sheet only;
//   3. ORDER_SET the order's approved drawing when the order has exactly one approved GA / drawing set.
// A drawing no. is never invented: a client file whose no. / revision is not clear is attached "to confirm".

export { TO_CONFIRM_KIND, toConfirmForMark, type ToConfirmFile } from './toConfirm';

/**
 * Our own drawing nos. – production / part drawings (CB/<docket>/PD, CB/<docket>/PD-2, CB/<docket>/PD/P-M1), drawing
 * capture parts / assemblies (CB/O12/ITEM/P-A1, CB/I5/DTRF/ASSY) and item-wise assembly drawings (CB/<docket>/AD-4P).
 * Never a client approved drawing no. Our GA sent for approval (CB/<docket>/GA-x) is not in this list: once the
 * client approves it, it is the approved drawing.
 */
export function isOurProductionNo(no: string | null | undefined): boolean {
  const s = norm(no).replace(/\s+/g, '');
  if (!s.startsWith('CB/')) return false;
  return /\/PD(\/|-|$)/.test(s) || /\/P-[^/]+$/.test(s) || /\/ASSY$/.test(s) || /\/(ITEM|DTRF)(\/|$)/.test(s) || /\/AD-[A-Z0-9]+$/.test(s);
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
/** A client drawing no. or null (blank / ours). */
export const clientNo = (v: unknown): string | null => {
  const s = str(v);
  return s && !isOurProductionNo(s) ? s : null;
};

/** Keys of the BOM line that may carry a drawing no. (the BOM's Drawing column as read). */
const HINT_KEYS = ['Drawing', 'drawing', 'Drawing No', 'Drawing no', 'drawingNo'];

/**
 * Step 1 – the approved drawing no. on the line: raw.fixDrawingNo (Fix line, a person) > raw.approvedDrawingNo (set by
 * the link job / "Confirm drawing no.") > the BOM's Drawing column > the drawing prefix of the mark
 * ("EPC-PD-2023-HT-011/R01"). Our production / part drawing no. in any of them is skipped (BOMs released from a drawing
 * capture carried it).
 */
export function lineApprovedNo(markNo: string | null, raw: unknown, lengthMm: number | null = null): string | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const set = clientNo(r.fixDrawingNo) ?? clientNo(r.approvedDrawingNo);
  if (set) return set;
  for (const k of HINT_KEYS) {
    const v = clientNo(r[k]);
    if (v) return v;
  }
  return markNo ? clientNo(splitMark(markNo, lengthMm).drawingNo) : null;
}

export type LinkSource = 'LINE' | 'ASSEMBLY' | 'ORDER_SET';
export const LINK_SOURCE_TEXT: Record<LinkSource, string> = {
  LINE: 'drawing no. on the BOM line',
  ASSEMBLY: 'approved sheet of the assembly',
  ORDER_SET: "the order's only approved drawing set",
};

export interface LinkPiece {
  markNo: string | null;
  raw: unknown;
  lengthMm: number | null;
  assemblyPrefix?: string | null;
}

export interface LinkCtx {
  /** Assembly prefix (upper case) -> clear approved drawing nos. of the sheets its views are tagged on. */
  sheetsByPrefix: Map<string, string[]>;
  /** Clear approved drawing nos. of the order (approved files / approval register / confirmed), any spelling. */
  orderSets: string[];
}

export interface LinkResult {
  drawingNo: string | null;
  source: LinkSource | null;
  /** Why nothing was linked (or which rule linked). */
  why: string;
}

/** Distinct by drawing key, first spelling kept. */
export function distinctNos(nos: (string | null | undefined)[]): string[] {
  const out = new Map<string, string>();
  for (const n of nos) {
    const s = clientNo(n);
    if (s && drawingKey(s) && !out.has(drawingKey(s))) out.set(drawingKey(s), s);
  }
  return [...out.values()];
}

/** The client-approved drawing of one BOM line by the rule above. */
export function linkApprovedDrawing(p: LinkPiece, ctx: LinkCtx): LinkResult {
  const line = lineApprovedNo(p.markNo, p.raw, p.lengthMm);
  if (line) return { drawingNo: line, source: 'LINE', why: LINK_SOURCE_TEXT.LINE };
  const prefix = norm(p.assemblyPrefix) || prefixOfMark(p.markNo) || null;
  const notes: string[] = [];
  if (prefix) {
    const sheets = distinctNos(ctx.sheetsByPrefix.get(prefix) ?? []);
    if (sheets.length === 1) return { drawingNo: sheets[0], source: 'ASSEMBLY', why: `${LINK_SOURCE_TEXT.ASSEMBLY} ${prefix}` };
    if (sheets.length > 1) notes.push(`assembly ${prefix} is tagged on ${sheets.length} approved sheets (${sheets.join(', ')})`);
  }
  const sets = distinctNos(ctx.orderSets);
  if (sets.length === 1) return { drawingNo: sets[0], source: 'ORDER_SET', why: LINK_SOURCE_TEXT.ORDER_SET };
  if (sets.length > 1) notes.push(`the order has ${sets.length} approved drawings (${sets.slice(0, 4).join(', ')}${sets.length > 4 ? ' …' : ''}) and the line names none`);
  return { drawingNo: null, source: null, why: notes.join('; ') || 'no drawing no. on the line and no approved drawing on the order' };
}

// ---------------------------------------------------------------- file names

export interface ParsedApprovedFile {
  drawingNo: string | null;
  revision: string | null;
  sheet: string | null;
  /** KNOWN = a library / BOM drawing no. in the name; LABELLED = written after "Drg No" / "Drawing No" / "Dwg No". */
  how: 'KNOWN' | 'LABELLED' | null;
}

const LABELLED = /(?:^|[^A-Z])(?:DRG|DWG|DRAWING)\s*(?:NO\.?(?![A-Z])|NUMBER|#)[\s.:#-]*([A-Z0-9][A-Z0-9./-]*)/;

/**
 * Drawing no. / revision / sheet from a file name by rules only: a known drawing no. (approved drawing library + the
 * order's BOM drawing nos.) contained in the name, else a no. written after "Drg No" / "Drawing No" / "Dwg No".
 * Anything else ("GA Drawings.pdf", "11KV DP structure.pdf") = no drawing no. (never guessed).
 */
export function parseApprovedFileName(fileName: string, known: string[]): ParsedApprovedFile {
  const p = parseDrawingFileName(fileName, known);
  if (p.drawingNo) return { ...p, how: 'KNOWN' };
  const base = fileName.replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ').toUpperCase();
  const m = base.match(LABELLED);
  const tok = m?.[1]?.replace(/[./-]+$/, '') ?? '';
  const ok = tok.length >= 4 && /\d/.test(tok) && !isOurProductionNo(tok);
  return { drawingNo: ok ? tok : null, revision: p.revision, sheet: p.sheet, how: ok ? 'LABELLED' : null };
}

export type FileVerdict =
  | { status: 'CLEAR'; drawingNo: string; revision: string; sheet: string | null; how: string }
  | { status: 'TO_CONFIRM'; drawingNo: string | null; revision: string | null; why: string };

/**
 * What a client drawing file may be linked as. `library` = latest APPROVED library row of the read drawing no. (null =
 * not in the library). No drawing no. = to confirm; a revision different from the library's = to confirm; no revision
 * on the file = the library's revision, else to confirm (a revision is never assumed).
 */
export function classifyApprovedFile(p: Pick<ParsedApprovedFile, 'drawingNo' | 'revision' | 'sheet' | 'how'>, library: { drawingNo: string; revision: string } | null): FileVerdict {
  if (!p.drawingNo) return { status: 'TO_CONFIRM', drawingNo: null, revision: p.revision, why: 'drawing no. not clear from the file name' };
  const fr = normRevision(p.revision);
  if (library) {
    const lr = normRevision(library.revision);
    if (fr !== null && lr !== null && fr !== lr) return { status: 'TO_CONFIRM', drawingNo: library.drawingNo, revision: p.revision, why: `revision on the file is ${p.revision}, the library has rev ${library.revision}` };
    return { status: 'CLEAR', drawingNo: library.drawingNo, revision: library.revision, sheet: p.sheet, how: p.how === 'KNOWN' ? 'library drawing no. in the file name' : 'drawing no. written in the file name' };
  }
  if (fr === null) return { status: 'TO_CONFIRM', drawingNo: p.drawingNo, revision: null, why: `drawing no. ${p.drawingNo} read from the file name, revision not clear` };
  return { status: 'CLEAR', drawingNo: p.drawingNo, revision: fr, sheet: p.sheet, how: p.how === 'KNOWN' ? 'BOM drawing no. in the file name' : 'drawing no. written in the file name' };
}

const DRAWING_WORDS = /drawing|\bdrg\b|\bdwg\b|\bga\b|approved|layout|\bsld\b|\bgtp\b/i;
const VIEWABLE = /\.(pdf|png|jpe?g|webp|tiff?)$/i;

/**
 * Order documents that are client drawings / GA / GTP / approval letters: kind DRAWING (not a spreadsheet), or a
 * PDF / image of another kind whose name speaks of drawings / GA / approval (attachments read as "PO" because an
 * unnamed PDF on a PO mail is most often the PO). Our offer, the PO copy itself and cancellation / rework papers are not.
 */
export function isClientDrawingDoc(d: { kind: string; fileName: string }): boolean {
  const n = d.fileName;
  if (/\.(xlsx?|xlsm|csv)$/i.test(n)) return false;
  if (d.kind === 'DRAWING') return true;
  if (['OFFER', 'CANCELLATION', 'REWORK_BASIS', 'INVOICE', 'EWAY', 'LR'].includes(d.kind)) return false;
  return VIEWABLE.test(n) && DRAWING_WORDS.test(n.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' '));
}

/** GTP / approval letter: client documents that are not a drawing sheet of a mark. */
export function docRole(fileName: string): 'GTP' | 'LETTER' | 'DRAWING' {
  const n = fileName.replace(/[_-]+/g, ' ');
  if (/\bgtp\b|guaranteed technical/i.test(n)) return 'GTP';
  if (/\bletter\b|approval (mail|letter)|\bmom\b/i.test(n) && !/drawing|\bdrg\b|\bdwg\b|\bga\b/i.test(n)) return 'LETTER';
  return 'DRAWING';
}

// ---------------------------------------------------------------- to confirm

export type MissingWhy = 'no approved drawing received' | 'received but drawing no. unclear' | 'letter only';

/** Why a mark is still without an approved drawing sheet (report "marks still without an approved drawing"). */
export function missingWhy(x: { letterOnly: boolean; toConfirm: number }): MissingWhy {
  if (x.letterOnly) return 'letter only';
  if (x.toConfirm > 0) return 'received but drawing no. unclear';
  return 'no approved drawing received';
}
