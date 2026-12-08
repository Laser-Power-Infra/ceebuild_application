import { drawingKey, norm } from './mapping';
import { LOW_CONFIDENCE } from '@/lib/drawingCapture/types';

// Approved sheets inside the PO documents (Puja 07-12-2026, Lanarsy order 2: 20 drawing nos "in master, sheet
// awaited" while the sheets were in one combined PDF "CEEBUILD APPROVED DRAWING.pdf"). A drawing that came with the
// PO is linked to the BOM's drawing no. by (1) the file name against the master + the order's own BOM drawing nos, then
// (2) the title block read once per file (AI, lite model, cached by file hash). Only an exact drawing-key match links;
// never fuzzy. Pure: the server loads the rows and the reading, this decides.

/** AI guard purpose of the title-block reading. */
export const TITLE_READ_PURPOSE = 'drawing_title_read';
/** Key of the stored reading in drawing_ai_extracts (the plain sha256 key is the full drawing capture). */
export const titleReadKey = (sha256: string) => `title1:${sha256}`;
/** Fix list of the AI-made links (Puja's AI review). */
export const AIDWG_LIST = 'aidwg';

export interface TitlePage {
  /** 1-based page of the file. */
  page: number;
  drawingNo: string | null;
  revision: string | null;
  sheet: string | null;
  confidence: number;
}
export interface TitleReading {
  pages: TitlePage[];
}

export const TITLE_PROMPT = `The document is one or more engineering drawing sheets (client-approved fabrication drawings).
For EVERY page of the document, read the TITLE BLOCK only and return one entry:
- page: 1-based page number in this document
- drawingNo: the drawing number exactly as printed in the title block (e.g. "EPC-PD-2023-HT-007A"); null if the page has no title block / drawing number (cover letter, index, blank)
- revision: the revision of that drawing as printed ("R0", "1", "A"); null if none
- sheet: the sheet number of that drawing ("1", "2"); null if none
- confidence: 0..1, how sure you are of the drawing number
Do not guess a number that is not printed. Do not read member tables, notes or the BOM.`;

export const TITLE_SCHEMA = {
  type: 'object',
  properties: {
    pages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          page: { type: 'integer' },
          drawingNo: { type: 'string', nullable: true },
          revision: { type: 'string', nullable: true },
          sheet: { type: 'string', nullable: true },
          confidence: { type: 'number' },
        },
        required: ['page', 'drawingNo', 'confidence'],
      },
    },
  },
  required: ['pages'],
};

const txt = (v: unknown, max = 150) => {
  const s = typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim() : '';
  return s && !/^(null|none|n\/?a|-+|–)$/i.test(s) ? s.slice(0, max) : null;
};

/** Revision as stored on drawing files: "Rev. 1" / "R1" / "R01" -> "1", "Rev A" -> "A". */
export function cleanRevision(v: unknown): string | null {
  const s = txt(v, 20);
  if (!s) return null;
  const m = s.toUpperCase().replace(/^(REV(ISION)?|R)[\s.:_-]*/, '');
  if (!m) return null;
  return /^\d+$/.test(m) ? String(Number(m)) : m.slice(0, 20);
}

/** Sheet as stored: "Sheet 2 of 3" / "SH-02" -> "2". */
export function cleanSheet(v: unknown): string | null {
  const s = txt(v, 30);
  if (!s) return null;
  const m = s.match(/\d{1,3}/);
  return m ? String(Number(m[0])) : null;
}

/** The AI answer, cleaned: one entry per page (first one wins), pages in order, confidence 0..1. */
export function normaliseTitleReading(raw: unknown): TitleReading {
  const arr = raw && typeof raw === 'object' && Array.isArray((raw as { pages?: unknown }).pages) ? ((raw as { pages: unknown[] }).pages) : [];
  const seen = new Set<number>();
  const pages: TitlePage[] = [];
  arr.forEach((p, i) => {
    const r = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
    const n = Number(r.page);
    const page = Number.isInteger(n) && n > 0 ? n : i + 1;
    if (seen.has(page)) return;
    seen.add(page);
    const c = Number(r.confidence);
    pages.push({ page, drawingNo: txt(r.drawingNo), revision: cleanRevision(r.revision), sheet: cleanSheet(r.sheet), confidence: Number.isFinite(c) ? Math.max(0, Math.min(1, c > 1 && c <= 100 ? c / 100 : c)) : 0 });
  });
  return { pages: pages.sort((a, b) => a.page - b.page) };
}

/**
 * A drawing file stored under its file name because no known drawing no. was in the name ("CEEBUILD APPROVED
 * DRAWING.pdf" -> drawingNo "CEEBUILD APPROVED DRAWING"), and still not a master / BOM drawing no.
 */
export function isFileNameFallback(row: { drawingNo: string; fileName: string }, knownKeys: Set<string>): boolean {
  const k = drawingKey(row.drawingNo);
  if (!k || knownKeys.has(k)) return false;
  const base = drawingKey(row.fileName.replace(/\.[a-z0-9]+$/i, ''));
  return k === base || (base.length > 150 && base.startsWith(k));
}

/** Drawing nos. the file name can be matched against: approved drawing master + the order's own BOM drawing nos. */
export function knownNosFor(master: (string | null | undefined)[], bom: (string | null | undefined)[]): string[] {
  const out = new Map<string, string>();
  for (const n of [...bom, ...master]) {
    const s = String(n ?? '').trim();
    if (s && drawingKey(s).length >= 4 && !out.has(drawingKey(s))) out.set(drawingKey(s), s);
  }
  return [...out.values()];
}

export interface TitleGroup {
  /** The BOM's spelling of the drawing no. */
  drawingNo: string;
  key: string;
  pages: number[];
  revision: string | null;
  sheet: string | null;
}

export type TitlePlan =
  | { mode: 'NONE'; why: string }
  /** The whole file is one drawing: relabel the file row. */
  | { mode: 'RELABEL'; group: TitleGroup }
  /** A combined file: one new file per drawing no. from its pages. */
  | { mode: 'SPLIT'; groups: TitleGroup[] };

/**
 * What to do with a file's reading. `wanted` = the order's BOM drawing nos. without an approved sheet. Pages read below
 * the confidence floor do not count. Exact drawing key only. One drawing no. on every read page = relabel the file;
 * several = split out the pages of each wanted drawing no.
 */
export function planTitleLinks(reading: TitleReading, wanted: string[], minConfidence = LOW_CONFIDENCE): TitlePlan {
  const want = new Map<string, string>();
  for (const w of wanted) if (drawingKey(w)) want.set(drawingKey(w), w);
  const read = reading.pages.filter((p) => p.drawingNo && drawingKey(p.drawingNo) && p.confidence >= minConfidence);
  if (!read.length) return { mode: 'NONE', why: 'no drawing no. read with enough confidence' };
  const byKey = new Map<string, TitlePage[]>();
  for (const p of read) {
    const k = drawingKey(p.drawingNo);
    byKey.set(k, [...(byKey.get(k) ?? []), p]);
  }
  const groups: TitleGroup[] = [];
  for (const [k, ps] of byKey) {
    const w = want.get(k);
    if (!w) continue;
    const revs = [...new Set(ps.map((p) => p.revision).filter((r): r is string => !!r))];
    const sheets = [...new Set(ps.map((p) => p.sheet).filter((s): s is string => !!s))];
    groups.push({ drawingNo: w, key: k, pages: ps.map((p) => p.page), revision: revs.length === 1 ? revs[0] : null, sheet: ps.length === 1 && sheets.length === 1 ? sheets[0] : null });
  }
  if (!groups.length) return { mode: 'NONE', why: `drawing no(s). read (${[...byKey.values()].map((p) => p[0].drawingNo).join(', ')}) are not BOM drawing nos. without a sheet` };
  groups.sort((a, b) => a.pages[0] - b.pages[0]);
  if (byKey.size === 1) return { mode: 'RELABEL', group: groups[0] };
  return { mode: 'SPLIT', groups };
}

// ---------------------------------------------------------------- fix records (undo needs these)

export type AidwgTarget =
  | { op: 'RELABEL'; fileId: number; old: { drawingNo: string; revision: string; sheet: string | null }; drawingNo: string }
  | { op: 'SPLIT'; fileId: number; fromFileId: number; drawingNo: string; pages: number[] };

/** Row key of an AI link: the source file + the drawing key (one row per drawing linked from a file). */
export const aidwgRowKey = (sourceFileId: number, drawingNo: string) => `${sourceFileId}:${drawingKey(drawingNo)}`;
export const aidwgTargetRef = (t: AidwgTarget) => JSON.stringify(t);
export function parseAidwgTarget(s: string | null | undefined): AidwgTarget | null {
  if (!s) return null;
  try {
    const t = JSON.parse(s) as AidwgTarget;
    if ((t?.op === 'RELABEL' || t?.op === 'SPLIT') && Number.isInteger(t.fileId)) return t;
  } catch {
    /* not ours */
  }
  return null;
}

/** File name of a split-out drawing: "<drawing no> (from <source file>).pdf". */
export const splitFileName = (drawingNo: string, sourceFileName: string) => `${norm(drawingNo).replace(/[^A-Z0-9._-]+/g, '_')}_from_${sourceFileName.replace(/\.[a-z0-9]+$/i, '').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 60)}.pdf`;

// ---------------------------------------------------------------- validate before linking (Puja 08-12-2026, Lanarsy)

/** Revision text for comparison: "Rev R0" = "R0" = "0" = "00"; "A" stays "A". */
export function normRevision(r: string | null | undefined): string | null {
  const t = String(r ?? '').trim().toUpperCase().replace(/^REV(ISION)?\.?\s*/, '').replace(/^R(?=\d)/, '');
  if (!t) return null;
  return /^\d+$/.test(t) ? String(Number(t)) : t;
}

export const DWG_CHECK_LIST = 'dwgcheck';

/**
 * A file read as drawing X may be linked to the library row X only when its revision matches the row's (when both are
 * known). Mismatch = "Needs check" (not linked). null = OK to link.
 */
export function linkProblem(file: { drawingNo: string; revision: string | null }, library: { drawingNo: string; revision: string | null } | null): string | null {
  if (!library) return null;
  const a = normRevision(file.revision);
  const b = normRevision(library.revision);
  if (a !== null && b !== null && a !== b) return `revision on the file is ${file.revision}, the library has rev ${library.revision}`;
  return null;
}
