// PER_MARK_DRAWINGS_1012 (Puja 10-12-2026: "I want the part drawing like the Lanarsy part drawing, same for all company
// part drawings.") – pure rules. Server side: src/modules/drawingmap/server/perMarkSheets.ts (one order), the Maintenance
// job src/modules/maintenance/server/jobPerMarkDrawings.ts, the automatic part drawings and PART_DRAWINGS_1012.
//  - A mark's part drawing = a per-mark sheet in the Lanarsy format (one A3 sheet per mark, ~70 % dimensional view,
//    part data, hole / feature schedule with source, final view, process stages, section view, title block with the
//    approved drawing reference). A file with one page per mark (page map), a one-part file (part code drawing) or a
//    file of one mark is such a sheet.
//  - A combined / multi-mark production drawing – a file linked to more than one mark with no page of its own for the
//    mark (LCC PO 42008150: 109 marks on one "CB/CEE-000523/PD r0") – is a REFERENCE only, never the mark's part drawing.
//  - Data of the per-mark sheet: the data the mark was validated with on the combined drawing (section, length, holes,
//    bends) > the captured features of the mark (approved-sheet features, source DRAWING first) > the BOM line. Holes
//    are never invented: none captured = "holes not captured – see approved drawing" in red (standard holes OFF).
//  - Carry-over: a sheet rendered ONLY from the data validated on the combined drawing (newest validation of the mark
//    is VALIDATED on it, same section / length as the BOM line) is recorded "Validated via <combined no.> r<rev>
//    (same data) – by <validator> <date>"; anything else waits for validation as normal.
// Tests: tests/perMarkSheets.test.ts.
import { sameSection, type DrawingData } from '@/lib/drawingValidation/data';
import type { DrawingContext, DrawingRef, PartDrawingModel } from '@/lib/fabdrawing/partAssembly';
import type { PartFeature } from './partLayout';
import { copyDrawingNo, copyPartModel, nextCopyRevision, type CopyLine } from './partDrawingCopy';
import { poNoKey } from '@/lib/orders/poNumber';
import { withCapturedHoles } from './holesCapture';

export const PER_MARK_JOB = 'PER_MARK_DRAWINGS_1012';
/** LCC PO 42008150 (docket CEE-000523): run first. */
export const PER_MARK_FIRST_PO = '42008150';

const day =(s: string | null | undefined) => (s ? String(s).slice(0, 10) : null);

// What is a per-mark sheet / a combined drawing: src/lib/drawingmap/sheetKind.ts (no imports – the mapping uses it too).
export { hasOwnPartSheet, isCombinedFor, referenceLabel, sheetFileFacts, type SheetFileFacts } from './sheetKind';

// ------------------------------------------------------------------ per mark: data and carry-over

export interface ValidationFact {
  drawingRef: string;
  status: string;
  by: string | null;
  at: string | null;
  data: DrawingData | null;
}

export interface PerMarkFacts {
  mark: string;
  /** The mark's (first) BOM line. */
  bom: { section: string | null; lengthMm: number | null };
  /** The combined drawing the mark is on now. */
  combined: { ref: string; drawingNo: string; revision: string };
  /** Factory validations of the mark (BOM mark + drawing mark, not deleted), NEWEST FIRST. */
  validations: ValidationFact[];
  /** Captured features of the mark (approved-sheet features, item BOM features): holes / bends; null = not captured. */
  captured: { holes: DrawingData['holes']; bends: DrawingData['bends'] } | null;
  /**
   * HOLES_CAPTURE_1012: holes / bends read from the client's approved sheet (source DRAWING only – library row, item
   * BOM or the order's approved file). Validated data without holes + these = no carry-over (the holes are new).
   */
  sheet?: { holes: DrawingData['holes']; bends: DrawingData['bends'] } | null;
  /** Change requests / client queries open on the mark. */
  openRequests: number;
  /** Assembly-drawing gate of the line (part drawings wait for the client's AD approval), null = free. */
  gate?: string | null;
}

export type PerMarkAction = 'MAKE' | 'CANNOT' | 'WAIT';
export type DataFrom = 'VALIDATED' | 'CAPTURED' | 'BOM';

export interface PerMarkDecision {
  action: PerMarkAction;
  reason: string;
  /** What the sheet is drawn from (MAKE / WAIT), null = cannot. */
  data: DrawingData | null;
  dataFrom: DataFrom | null;
  /** The sheet is rendered only from the data validated on the combined drawing: recorded "Validated via …". */
  carryOver: boolean;
  /** Validator / date of the combined drawing's validation (carry-over). */
  by: string | null;
  at: string | null;
}

const STATUS_TEXT: Record<string, string> = {
  PENDING: 'pending factory validation',
  CHANGE_REQUESTED: 'change requested',
  CLARIFICATION_AWAITED: 'clarification awaited from the client',
  SUPERSEDED: 'validation superseded',
};

const L = (n: number | null | undefined) => (n != null && Number(n) > 0 ? Number(n) : null);

/**
 * Per mark with only a combined drawing: what the per-mark sheet is drawn from and whether its validation carries over.
 * Data: validated data on the combined drawing (when it still agrees with the BOM line) > captured features (holes /
 * bends with the BOM section / length) > the BOM line alone (holes not captured – never invented).
 */
export function perMarkDecision(f: PerMarkFacts): PerMarkDecision {
  const none = (action: PerMarkAction, reason: string): PerMarkDecision => ({ action, reason, data: null, dataFrom: null, carryOver: false, by: null, at: null });
  if (f.openRequests > 0) return none('CANNOT', 'cannot make – change request / client query open on the mark (resolve it first; the combined drawing stays the reference)');
  const last = f.validations[0] ?? null;
  const c = f.combined;
  const label = `${c.drawingNo} r${c.revision}`;
  let why: string;
  if (last && last.drawingRef === c.ref && last.status === 'VALIDATED' && last.data) {
    const d = last.data;
    const secOk = !!String(d.section ?? '').trim() && (!f.bom.section || sameSection(d.section, f.bom.section));
    const lenOk = L(d.lengthMm) !== null && (L(f.bom.lengthMm) === null || Number(d.lengthMm) === Number(f.bom.lengthMm));
    if (secOk && lenOk) {
      // HOLES_CAPTURE_1012: validated without holes / bends while the approved sheet (captured) shows them – the sheet
      // gets them and waits for validation (never "same data").
      const cap = withCapturedHoles(d, f.sheet);
      if (cap.holes || cap.bends) {
        if (f.gate) return { ...none('WAIT', f.gate), data: cap.data, dataFrom: 'CAPTURED' };
        return { action: 'MAKE', reason: `waits for validation – holes captured from the approved sheet (validated on ${label} without ${cap.holes ? 'holes' : 'bends'})`, data: cap.data, dataFrom: 'CAPTURED', carryOver: false, by: null, at: null };
      }
      if (f.gate) return { ...none('WAIT', f.gate), data: d, dataFrom: 'VALIDATED' };
      return { action: 'MAKE', reason: `validated on ${label} by ${last.by ?? '?'}${last.at ? ` ${day(last.at)}` : ''} – same data carried over`, data: d, dataFrom: 'VALIDATED', carryOver: true, by: last.by, at: last.at };
    }
    why = `BOM line changed after the validation on ${label} (validated ${d.section ?? '–'} × ${d.lengthMm ?? '–'} mm, BOM ${f.bom.section ?? '–'} × ${f.bom.lengthMm ?? '–'} mm)`;
  } else if (last && last.drawingRef === c.ref) why = `${STATUS_TEXT[last.status] ?? last.status.toLowerCase()} on ${label}`;
  else if (last && last.status === 'VALIDATED') why = `validated on another drawing (${last.drawingRef}), not on ${label}`;
  else if (last) why = `${STATUS_TEXT[last.status] ?? last.status.toLowerCase()} (${last.drawingRef})`;
  else why = `not validated on ${label}`;
  const section = String(f.bom.section ?? '').trim();
  const len = L(f.bom.lengthMm);
  const missing = [!section ? 'section missing on the BOM line' : '', !len ? 'cut length missing on the BOM line' : ''].filter(Boolean);
  if (missing.length) return none('CANNOT', `cannot make – ${missing.join('; ')}`);
  const holes = f.captured?.holes ?? null;
  const bends = f.captured?.bends ?? null;
  const data: DrawingData = { section, lengthMm: len, holes, bends };
  const dataFrom: DataFrom = holes !== null || bends !== null ? 'CAPTURED' : 'BOM';
  if (f.gate) return { ...none('WAIT', f.gate), data, dataFrom };
  return { action: 'MAKE', reason: `waits for validation – ${why}`, data, dataFrom, carryOver: false, by: null, at: null };
}

/** "same data" check used by the tests and the report: the sheet's geometry = the validated geometry. */
export function sameData(a: DrawingData | null, b: DrawingData | null): boolean {
  if (!a || !b) return false;
  const key = (d: DrawingData) =>
    JSON.stringify([
      String(d.section ?? '').toUpperCase().replace(/[^A-Z0-9.]/g, ''),
      d.lengthMm ?? null,
      d.holes === null ? null : [...d.holes].map((h) => `${h.diaMm}@${h.positionMm}/${h.gaugeMm ?? ''}`).sort(),
      d.bends === null ? null : [...d.bends].map((x) => `${x.positionMm}@${x.angleDeg}`).sort(),
    ]);
  return key(a) === key(b);
}

export const DATA_FROM_TEXT: Record<DataFrom, string> = {
  VALIDATED: 'data validated on the combined drawing',
  CAPTURED: 'captured features (approved sheet) + BOM line',
  BOM: 'BOM line only (holes not captured)',
};

// ------------------------------------------------------------------ the sheet

export const perMarkDrawingNo = copyDrawingNo;
export const nextPerMarkRevision = nextCopyRevision;

/**
 * The per-mark sheet's model: the mark's BOM line, the decided geometry (section, length, holes, bends) and its slots /
 * notches / welds, the order's title block (PO / party / project / state + approved drawing reference). Holes are never
 * assumed: holes not captured stay null and the sheet says so in red.
 */
export function perMarkModel(i: { line: CopyLine; data: DrawingData; dataFrom: DataFrom; features: PartFeature[]; ctx: DrawingContext; ref: DrawingRef; parentNo: string | null; combined: { drawingNo: string; revision: string }; needsForming?: boolean | null }): PartDrawingModel {
  const model = copyPartModel({ line: i.line, data: i.data, features: i.features, ctx: i.ctx, ref: i.ref, parentNo: i.parentNo, needsForming: i.needsForming ?? null, sourceToConfirm: null });
  model.holesNeverAssumed = true;
  model.basis = `${model.basis} · per-mark sheet – ${DATA_FROM_TEXT[i.dataFrom]}; combined drawing ${i.combined.drawingNo} r${i.combined.revision} = reference only`;
  if (i.data.holes === null) model.toConfirm = [...new Set([...model.toConfirm, `Holes not captured – see approved drawing${i.parentNo ? ` ${i.parentNo}` : ''} (never assumed)`])];
  return model;
}

// ------------------------------------------------------------------ texts

export function carryOverRemark(i: { combinedNo: string; combinedRev: string; by: string | null; at: string | null }): string {
  return `Validated via ${i.combinedNo} r${i.combinedRev} (same data) – by ${i.by ?? '?'}${i.at ? ` ${day(i.at)}` : ''}. Per-mark sheet made by ${PER_MARK_JOB} (Puja 10-12-2026) – Satya to confirm the per-mark sheet.`;
}

export function waitRemark(i: { combinedNo: string; combinedRev: string; reason: string }): string {
  return `Per-mark sheet from the combined drawing ${i.combinedNo} r${i.combinedRev} (reference only) – ${i.reason.replace(/^waits for validation – /, 'waits for validation: ')}.`.slice(0, 1000);
}

const list = (m: string[]) => `${m.slice(0, 40).join(', ')}${m.length > 40 ? ` … (+${m.length - 40})` : ''}`;

/** Line added to Satya's "Validate part drawings of <PO>" task for the carried-over marks. */
export function confirmSheetsText(i: { marks: string[]; combined: string[] }): string {
  return `Confirm per-mark sheets (${PER_MARK_JOB}, Puja 10-12-2026): ${i.marks.length} mark(s) validated via the combined drawing ${i.combined.join(', ')} (same data) – ${list(i.marks)}. Check each per-mark sheet against the approved sheet (Factory › Section release › Part drawings).`;
}

/** Line for the marks whose per-mark sheet waits for validation. */
export function validateSheetsText(i: { marks: string[]; combined: string[] }): string {
  return `Validate per-mark sheets (${PER_MARK_JOB}): ${i.marks.length} mark(s) – not validated on the combined drawing ${i.combined.join(', ')} or the data differs – ${list(i.marks)}.`;
}

/** Task text lines kept when the automatic path refreshes the task (job lines "Confirm …"). */
export function keptTaskLines(details: string | null | undefined): string[] {
  return String(details ?? '')
    .split('\n')
    .filter((l) => /^(Confirm per-mark sheets|Confirm copies|Validate per-mark sheets|Holes captured)/.test(l.trim()));
}

/** Title of a new task when none is open. */
export function perMarkTaskTitle(po: string, carried: number, waiting: number): string {
  const parts = [carried ? `confirm ${carried} per-mark sheet${carried === 1 ? '' : 's'}` : '', waiting ? `${waiting} mark${waiting === 1 ? '' : 's'} to validate` : ''].filter(Boolean);
  return `Validate part drawings of ${po}: ${parts.join(' + ')}`.slice(0, 200);
}

// ------------------------------------------------------------------ input / order

/** Box: po=<PO no.>|<PO no.> (any spelling). Empty = every live order with a combined drawing. */
export function parsePerMarkInput(input: Record<string, unknown> | null | undefined): { pos: string[] } {
  const raw = input?.po ?? input?.pos ?? input?.PO ?? null;
  const pos = (Array.isArray(raw) ? raw.map(String) : raw == null ? [] : String(raw).split('|')).map((s) => s.trim()).filter(Boolean);
  return { pos };
}

/** LCC (PO 42008150) first, then by order id. */
export function perMarkOrderSort<T extends { id: number; poNumber: string }>(orders: T[]): T[] {
  const first = poNoKey(PER_MARK_FIRST_PO);
  return [...orders].sort((a, b) => Number(poNoKey(b.poNumber) === first) - Number(poNoKey(a.poNumber) === first) || a.id - b.id);
}
