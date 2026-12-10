// Client drawing files attached to an order's marks "to confirm" (Puja 10-12-2026): the drawing no. / revision of the
// file is not clear, so it is shown amber next to the part drawing for the shop floor / QC, never counted as the
// approved drawing until an Admin / the BOM owner confirms it. Pure, no imports (used by client components).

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
}

/** The to-confirm files that apply to a mark (its own marks list, or order-level). */
export function toConfirmForMark(files: ToConfirmFile[], markNo: string | null | undefined): ToConfirmFile[] {
  const m = String(markNo ?? '').trim().toUpperCase();
  return files.filter((f) => f.scope === 'ORDER' || f.marks.includes(m));
}
