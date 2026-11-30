/** Client-safe types of the common part codes (Puja 30-11, item 24). */

export interface PartCodeMarkView {
  linkId: number;
  orderId: number;
  poNumber: string;
  client: string | null;
  deliveryDue: string | null;
  markNo: string;
  lengthMm: number;
  drawingNo: string | null;
  drawingRev: string | null;
  status: 'SUGGESTED' | 'CONFIRMED' | 'REJECTED' | 'DETACHED';
  reason: string | null;
  /** Pieces of the mark (BOM total qty / planned on the job lines). */
  need: number;
  planned: number;
  cut: number;
  /** Through the shop steps on the mark's own lines. */
  shopDone: number;
  /** Pieces of the part code's shop pool allocated to this mark (delivery-date priority). */
  allocated: number;
  /** Marking / stamping done (pieces). */
  stamped: number;
  galvSent: number;
  galvReceived: number;
  pending: number;
}

export interface PartCodeView {
  id: number;
  code: string;
  status: 'SUGGESTED' | 'CONFIRMED' | 'SPLIT';
  section: string | null;
  sectionKey: string;
  grade: string | null;
  lengthMm: number;
  features: { kind: string; text: string }[];
  note: string | null;
  drawingFileId: number | null;
  drawingNo: string | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
  splitBy: string | null;
  splitAt: string | null;
  splitReason: string | null;
  orders: number;
  /** Part-code (shop floor) level. */
  shop: { planned: number; cut: number; ready: number; pending: number; steps: { key: string; planned: number; done: number }[] };
  marks: PartCodeMarkView[];
}

export interface HeldBackView {
  baseKey: string;
  section: string;
  grade: string;
  lengthMm: number;
  incomplete: number;
  marks: { orderId: number; poNumber: string; markNo: string; complete: boolean; gaps: string[] }[];
}

export interface SuggestionRunResult {
  dryRun: boolean;
  orders: number;
  marks: number;
  marksComplete: number;
  marksWithoutFeatures: number;
  newCodes: number;
  newCodeMarks: number;
  addedToExisting: number;
  heldBackGroups: number;
  heldBackMarks: number;
  detached: number;
  movedToNewCode: number;
  heldBack: HeldBackView[];
  suggested: { code: string | null; marks: { poNumber: string; markNo: string }[]; key: string }[];
}

export interface PartCodesPageData {
  codes: PartCodeView[];
  canValidate: boolean;
}
