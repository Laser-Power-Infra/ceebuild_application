// Client-safe types of the stock-based production plan (Puja 28-11-2026).
import type { JobStep } from '@/lib/planning/jobSteps';
import type { BarGroupRow } from '@/lib/planning/cutNextStep';

export type JobStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'DONE' | 'ON_HOLD';
export const JOB_STATUS_LABELS: Record<JobStatus, string> = { NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', DONE: 'Done', ON_HOLD: 'On hold' };

export interface StepProgress extends JobStep {
  planned: number;
  done: number;
  machineCode: string | null;
  hours: number | null;
}

export interface JobLineView {
  id: number;
  markNo: string;
  /** Part No. (4P-5 / BO-n / JB-n) from the assembly drawings, shown next to the mark when set. */
  partNo?: string | null;
  drawingNo: string | null;
  drawingRev: string | null;
  drawingMark: string | null;
  memberName: string | null;
  lengthMm: number | null;
  piecesPlanned: number;
  piecesCut: number;
  steps: StepProgress[];
  holdReason: string | null;
  status: JobStatus;
  lastUpdate: { date: string; shift: string; by: string | null } | null;
  /** Common part code of the mark (item 24), when one is suggested / confirmed. */
  partCode?: string | null;
}

export interface JobView {
  id: number;
  jobNo: string;
  sourceType: 'STOCK' | 'RECEIPT' | 'NEW_RM';
  sourceRef: string | null;
  /** The source steel lot has no traceable TC / NABL report: "NABL TEST TO BE ARRANGED" (not a block). */
  nablFlag?: boolean;
  sectionKey: string;
  sectionLabel: string | null;
  barLengthMm: number | null;
  bars: number;
  barsPulled: number;
  pattern: number[];
  cutsPerBar: number;
  cutsPlanned: number;
  cutsDone: number;
  remnantMm: number;
  scrapMm: number;
  cutMethod: string | null;
  location: string | null;
  plannedDate: string | null;
  shift: string | null;
  holdReason: string | null;
  status: JobStatus;
  lines: JobLineView[];
}

export interface PlanSummary {
  piecesTotal: number;
  piecesDone: number;
  cutsTotal: number;
  cutsDone: number;
  holes: { label: string; planned: number; done: number }[];
  stockLines: { fullyUsed: number; partlyUsed: number; notPulled: number };
  piecesFromStock: number;
  piecesFromReceipts: number;
  piecesPendingNewRm: number;
  machineHours: { op: string; machineCode: string | null; hours: number }[];
  marksOnHold: number;
}

export interface ProductionPlanView {
  orderId: number;
  poNumber: string;
  generatedAt: string | null;
  generatedBy: string | null;
  jobs: JobView[];
  summary: PlanSummary;
  /** Marks held for drawing detail, with what is known about their drawing (for the operations editor). */
  heldMarks: { markNo: string; drawingNo: string | null; drawingMark: string | null; drawingId: number | null; reason: string }[];
  /** Per BOM item: required, covered by reserved bars (job refs), balance not yet covered. */
  coverage: { markNo: string; sectionLabel: string; lengthMm: number; required: number; covered: number; balance: number; refs: string }[];
  /** Bars with no planned job in these sections: leave in store. */
  notToBeCut: NotToBeCut[];
  cards: CardView[];
  /** Auto part drawings (mark -> generated drawing id) and the item assembly drawing of the order. */
  /** approvedFiles = drawingKey() of the approved drawings with an uploaded sheet. */
  drawings: { parts: Record<string, number>; assembly: number | null; approvedFiles: string[] };
}

export interface NotToBeCut {
  source: string;
  sectionKey: string;
  section: string;
  lengthMm: number;
  nos: number;
  location: string | null;
  /** "No planned job", or the store's reason (e.g. "Not to be cut – not as per drawing (Satya)"). */
  reason: string;
}

export interface CardView {
  id: number;
  cardNo: string;
  jobId: number;
  jobNo: string;
  bars: number;
  status: 'IN_PROGRESS' | 'CLOSED';
  machineCode: string | null;
  startedBy: string | null;
  startedAt: string;
  closedAt: string | null;
  closeNote: string | null;
  /** Combined card no (one card per section + bar length across orders). */
  combinedNo: string | null;
}

export interface StartOption {
  sectionKey: string;
  sectionLabel: string;
  barLengthMm: number;
  freeBars: number;
  jobs: { jobId: number; jobNo: string; orderId: number; poNumber: string; source: string; location: string | null; freeBars: number; pattern: number[]; remnantMm: number; marks: string[] }[];
}

/** Approved drawing of a job-card mark, printed next to its part drawing (Puja 10-12-2026). */
export interface JobCardApproved {
  /** "Approved drawing EPC-PD-2023-HT-011 r1" / "Approved drawing not available (…)". */
  label: string;
  href: string | null;
  /** AVAILABLE = sheet on file; LETTER = approved by the client's letter, sheet to upload; MISSING = red. */
  state: 'AVAILABLE' | 'LETTER' | 'MISSING';
  uploadHref: string;
  superseded: { revision: string; href: string }[];
  toConfirm: { fileName: string; href: string; orderLevel: boolean }[];
}

export interface JobCardPrint {
  /** Open "NABL TEST TO BE ARRANGED" flags of the steel lots this card uses (never a block). */
  qaFlags: string[];
  cardNo: string;
  status: string;
  startedAt: string;
  startedBy: string | null;
  machineCode: string | null;
  /** Works order no(s). "WO-29" / "WO-29 + WO-31" (rule 241: no client PO, party, project or State on a factory card). */
  wo: string;
  jobNo: string;
  source: string | null;
  location: string | null;
  section: string;
  barLengthMm: number | null;
  bars: number;
  pattern: number[];
  cutsPerBar: number;
  cutMethod: string | null;
  remnantMm: number;
  scrapMm: number;
  /** Combined card: one per section + bar length, with every order's pieces (each tagged WO no. + mark). */
  combinedNo: string | null;
  orders: { id: number; wo: string }[];
  lines: { orderId: number; wo: string; jobNo: string; cardNo: string; partDrawingId: number | null; assemblyDrawingId: number | null; markNo: string; partNo: string | null; drawingNo: string | null; drawingRev: string | null; memberName: string | null; lengthMm: number | null; pieces: number; steps: JobStep[]; holdReason: string | null; partCode: string | null; approved?: JobCardApproved | null }[];
  /** Confirmed part codes on the card (cutting / punching / drilling / bending by part code), with the mark / WO split. */
  partCodes: { code: string; lengthMm: number | null; pieces: number; split: { wo: string; markNo: string; partNo: string | null; pieces: number }[] }[];
  /**
   * Every job portion of the card with its own pattern and bars (a combined card has one per order / job, Puja
   * 10-12-2026), bar by bar: each cut with WO no. + mark and the next step after cutting (src/lib/planning/cutNextStep.ts).
   */
  jobs: { jobNo: string; cardNo: string; orderId: number; wo: string; source: string | null; location: string | null; barLengthMm: number | null; bars: number; pattern: number[]; cutsPerBar: number; cutMethod: string | null; remnantMm: number; scrapMm: number; barGroups: BarGroupRow[] }[];
}

export interface FeatureInput {
  kind: string;
  diaMm?: number | null;
  count?: number | null;
  bendAngle?: number | null;
  note?: string | null;
}
