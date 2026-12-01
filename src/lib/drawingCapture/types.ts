// Drawing -> BOM auto-capture (Puja 28-11-2026). Client-safe types, no I/O.

/** Below this confidence a captured value is highlighted and must be confirmed (never guessed). */
export const LOW_CONFIDENCE = 0.7;

/** Where a value came from: read by AI, typed / confirmed by a user, or a template rule. */
export type ValueSource = 'AI' | 'MANUAL' | 'TEMPLATE';

export interface Captured<T = string> {
  value: T | null;
  /** 0..1. MANUAL values are 1 (a person confirmed them). */
  confidence: number;
  source: ValueSource;
  note?: string | null;
}

export const isLow = (c: Captured<unknown> | null | undefined) => !c || c.value === null || c.value === '' || c.confidence < LOW_CONFIDENCE;

export interface CaptureHeader {
  drawingNo: Captured;
  revision: Captured;
  sheet: Captured;
  title: Captured;
  client: Captured;
  department: Captured;
  approvalRef: Captured;
  approvalDate: Captured;
  scale: Captured;
}
export const HEADER_FIELDS: { key: keyof CaptureHeader; label: string }[] = [
  { key: 'drawingNo', label: 'Drawing no.' },
  { key: 'revision', label: 'Revision' },
  { key: 'sheet', label: 'Sheet' },
  { key: 'title', label: 'Title' },
  { key: 'client', label: 'Client' },
  { key: 'department', label: 'Department' },
  { key: 'approvalRef', label: 'Approval ref.' },
  { key: 'approvalDate', label: 'Approval date' },
  { key: 'scale', label: 'Scale' },
];

export interface GtpRow {
  item: string;
  section: string;
  specification: string;
  finish: string;
  standard: string;
  confidence: number;
  /** 1-based page of the document the row was read from (BOM check source reference). */
  page?: number | null;
}

export interface CapturedMember {
  /** Mark / part no. as printed on the drawing (null when the drawing has none). */
  mark?: string | null;
  /** 1-based page of the document the member was read from. */
  page?: number | null;
  name: string;
  section: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  governingDims: string | null;
  confidence: number;
  note: string | null;
}

export interface CaptureRemark {
  text: string;
  /** HANDWRITTEN_CORRECTION = marked by the client on the drawing: to be checked. */
  kind: 'HANDWRITTEN_CORRECTION' | 'NOTE';
  confidence: number;
}

export interface CaptureResult {
  header: CaptureHeader;
  productType: Captured;
  gtp: GtpRow[];
  /** Governing dimensions by key (see DTR_PARAMS), as read from the drawing. */
  dimensions: { key: string; label: string; valueMm: number | null; confidence: number; note: string | null }[];
  members: CapturedMember[];
  remarks: CaptureRemark[];
  rotationApplied: number | null;
  /** Total steel weight per set printed on the drawing / GTP, if given (kg), with its page. */
  drawingWeightKg?: { value: number | null; page: number | null; confidence: number } | null;
}

/** One line of a draft BOM made from the drawing. */
export interface DraftBomLine {
  mark: string;
  member: string;
  item: string;
  section: string;
  /** kg per m (kg per piece for bought-out). */
  kgPerM: number | null;
  lengthMm: number | null;
  qtyPerSet: number;
  unitWtKg: number | null;
  wtPerSetKg: number | null;
  totalQty: number;
  totalWtKg: number | null;
  /** STRUCTURE | BOUGHT_OUT */
  category: 'STRUCTURE' | 'BOUGHT_OUT';
  /** How the length / qty were derived (formula with the captured values). */
  basis: string;
  /** Lowest confidence of the inputs behind the line. */
  confidence: number;
  /** "CONFIRM" items: assumed or unclear, for production to check. */
  flags: string[];
  /** Group in the assembly (posts, belting, mesh strips, gate, latch, hardware). */
  group: string;
}

export interface DraftBom {
  template: 'DTR_FENCING' | 'AI_TAKEOFF';
  sets: number;
  lines: DraftBomLine[];
  wtPerSetKg: number;
  totalWtKg: number;
  /** Open points for production (values below the confidence limit, assumptions). */
  openPoints: string[];
}
