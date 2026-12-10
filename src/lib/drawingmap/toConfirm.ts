// Client drawing files attached to an order's marks "to confirm" (Puja 10-12-2026): the drawing no. / revision of the
// file is not clear, so it is shown amber next to the part drawing for the shop floor / QC, never counted as the
// approved drawing until an Admin / the BOM owner confirms it. Pure, no imports (used by client components).
//
// Grandfather (fix 10-12-2026, LCC PO 42008150): a mark whose CURRENT part drawing was validated against such a file
// has it confirmed – the validator compared the part drawing with that sheet. The file is then no longer "to confirm"
// for that mark (confirmedMarks) and is its approved drawing (src/lib/drawingmap/validatedConfirm.ts).

/** drawing_files.kind of a client file attached to an order's marks while its drawing no. / revision is not clear. */
export const TO_CONFIRM_KIND = 'APPROVED_TO_CONFIRM';

export interface ToConfirmFile {
  fileId: number;
  fileName: string;
  href: string;
  /** MARKS = the marks of the item / GA the file covers; ORDER = order-level (all marks), to confirm. */
  scope: 'MARKS' | 'ORDER';
  /** Upper-case marks (scope MARKS). */
  marks: string[];
  why: string;
  /** Drawing no. / revision read but not clear (shown as a hint, never used until confirmed). */
  hint: string | null;
  /** Upper-case marks whose current part drawing was validated against this file: confirmed for them (grandfather). */
  confirmedMarks?: string[];
}

/** The to-confirm files that apply to a mark (its own marks list, or order-level) – not the ones confirmed for it by validation. */
export function toConfirmForMark(files: ToConfirmFile[], markNo: string | null | undefined): ToConfirmFile[] {
  const m = String(markNo ?? '').trim().toUpperCase();
  return files.filter((f) => (f.scope === 'ORDER' || f.marks.includes(m)) && !(f.confirmedMarks ?? []).includes(m));
}

/** A client file confirmed for a mark by the validation of the mark's current part drawing against it. */
export interface ValidationConfirm {
  fileId: number;
  fileName: string;
  href: string;
  /** The approved reference as validated (drawing no. / file shown on the validation page). */
  drawingNo: string;
  revision: string | null;
  /** Validator as recorded on the validation. */
  by: string;
  /** Validation date (yyyy-mm-dd), null when not recorded. */
  at: string | null;
  validationId: number;
}

const dmy = (ymd: string) => ymd.slice(0, 10).split('-').reverse().join('-');

/** "confirmed by validation: Satya 09-12-2026". */
export const validationConfirmText = (c: Pick<ValidationConfirm, 'by' | 'at'>) => `confirmed by validation: ${c.by}${c.at ? ` ${dmy(c.at)}` : ''}`;

/** "Approved drawing – CIP Approved MSDSS Supporting Structures Drawings r0 (confirmed by validation: Satya 09-12-2026)". */
export const validationConfirmLabel = (c: Pick<ValidationConfirm, 'drawingNo' | 'revision' | 'by' | 'at'>) =>
  `Approved drawing – ${c.drawingNo}${c.revision ? ` r${c.revision}` : ''} (${validationConfirmText(c)})`;
