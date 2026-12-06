import type { SmRow } from '@/lib/planning/stockMissing';
import type { CutTag } from '@/lib/planning/dailyPlan';

// Client-safe types of Daily Plan -> production card -> entry (Puja build guide 01-12-2026). No money / rates.

export interface BarStock {
  lengthMm: number;
  nos: number;
  /** Bars already on open daily plans (draft / released). */
  onPlans: number;
  available: number;
  /** reserved new bar / old stock / offcut */
  source: string;
}

export interface PlanSection {
  sectionKey: string;
  label: string;
  kgPerM: number | null;
  openPieces: number;
  openKg: number | null;
  orders: string[];
  lengths: { lengthMm: number; open: number }[];
  bars: BarStock[];
}

export interface PlanOptions {
  date: string;
  kerfMm: number;
  minOffcutMm: number;
  endAllowanceMm: number;
  sections: PlanSection[];
  /** Orders whose BOM is still a draft (not validated by Satya): not planned. */
  draftBoms: string[];
  /** Production priority per order with open BOM balance (plan fills bars / machines in this order). */
  priorities: OrderPriorityRow[];
  /** Sections with open BOM balance and no bar to plan from (raise an indent). */
  stockMissing: StockMissingRow[];
  /** Every section + order lot with open BOM balance: Plan now / Ordered – awaiting / Missing, indent / PO status, vendor (user 04-12-2026). */
  lots: SmRow[];
  /** Orders whose BOM is still a draft (not validated) – not planned. */
  draftBomRows: { orderId: number; poNumber: string; client: string | null; deliveryDue: string | null; kg: number | null }[];
  /** Vendors the Admin can pick as proposed vendor. */
  vendorChoices: string[];
}

export interface OrderPriorityRow {
  orderId: number;
  poNumber: string;
  client: string | null;
  deliveryDue: string | null;
  openPieces: number;
  openKg: number | null;
  priority: 'HIGH' | 'NORMAL' | 'LOW';
  label: string;
  /** MANUAL = set by Admin; AUTO = from the due date + forecast slip. */
  source: 'MANUAL' | 'AUTO';
  why: string;
}

export interface StockMissingRow {
  sectionKey: string;
  label: string;
  openPieces: number;
  openKg: number | null;
  orders: { orderId: number; poNumber: string }[];
  reason: 'NO_STOCK' | 'ALL_ON_PLANS';
}

/** Stage-wise done / balance of one mark (nos, kg) over its production cards. */
export interface MarkStageRow {
  markNo: string;
  section: string | null;
  required: number;
  unitWtKg: number | null;
  routeSource: string | null;
  route: string[];
  stages: { op: string; label: string; doneNos: number; doneKg: number | null; balanceNos: number; balanceKg: number | null }[];
  cards: string[];
}

export interface CardOpView {
  id: number;
  operation: string;
  opLabel: string;
  machineId: number | null;
  machineCode: string | null;
  sequence: number;
  plannedPcs: number;
  plannedKg: number | null;
  made: number;
}

export interface CardLineView {
  id: number;
  orderId: number;
  poNumber: string;
  client: string | null;
  markNo: string;
  /** Part No. (assembly prefix + approved item no., 4P-5 / BO-n / JB-n) – the shop key, shown next to the mark. */
  partNo: string | null;
  /** BOM line on supply hold (DISCLAIMER, until the client confirms in writing). */
  supplyHold: boolean;
  bomLineId: number | null;
  partCode: string | null;
  member: string | null;
  cutLengthMm: number;
  plannedPcs: number;
  kg: number | null;
  partDrawingFileId: number | null;
  approvedDrawingNo: string | null;
  /** Approved drawing of the line's Drawing No. (latest approved revision); state != AVAILABLE = "Approved drawing not available". */
  approved: { drawingNo: string | null; revision: string | null; ref: string | null; href: string | null; state: 'AVAILABLE' | 'AWAITING_FILE' | 'MISSING' };
  route: { op: string; label: string }[];
  routeSource: string | null;
  routeHold: string | null;
  /** THREADING = outside job-work card (G.M. Dalui) after cutting. */
  outsideProcess: string | null;
  priorityNote: string | null;
  /** HIGH / NORMAL / LOW at generation. */
  priority: string | null;
  status: string;
  made: Record<string, number>;
}

export interface CardView {
  id: number;
  cardNo: string;
  cardDate: string;
  planNo: string;
  planStatus: string;
  sectionLabel: string;
  barLengthMm: number;
  /** Bar patterns; `tags` = order tag (PO + mark) per cut, missing on plans made before 06-12-2026. */
  pattern: { cuts: number[]; tags?: CutTag[] | null; bars: number; scrapMm: number; scrapPct: number }[];
  barsUsed: number;
  scrapMm: number;
  scrapPct: number;
  pieces: number;
  status: string;
  /** Admin override to release without an approved drawing (who, when, reason). */
  drawingOverride: { by: string | null; at: string; reason: string | null } | null;
  /** Satya's validation before issue (null = not validated yet). */
  validated: { by: string | null; at: string; note: string | null } | null;
  lines: CardLineView[];
  ops: CardOpView[];
}

export interface PlanView {
  id: number;
  planNo: string;
  planDate: string;
  status: string;
  createdBy: string | null;
  releasedBy: string | null;
  releasedAt: string | null;
  /** Released by an Admin without Satya's validation of every card (reason logged). */
  validationOverride: { by: string | null; at: string; reason: string | null } | null;
  lines: { id: number; lineNo: number; item: string | null; sectionKey: string; sectionLabel: string; barLengthMm: number; qtyBars: number; qtyKg: number | null; source: string | null; remarks: string | null }[];
  cards: CardView[];
  machinePlan: { machineCode: string; operation: string; opLabel: string; cardNo: string; sequence: number; plannedPcs: number; plannedKg: number | null }[];
}

export interface EntryMachine {
  id: number;
  code: string;
  name: string;
  operation: string;
  opLabel: string;
  openLines: number;
}

export interface EntryLine {
  cardLineId: number;
  cardNo: string;
  cardDate: string;
  poNumber: string;
  markNo: string;
  /** Part No. (4P-5 / BO-n / JB-n) shown next to the mark when set. */
  partNo: string | null;
  partCode: string | null;
  sectionLabel: string;
  cutLengthMm: number;
  operation: string;
  opLabel: string;
  plannedPcs: number;
  made: number;
  balance: number;
  prevOp: string | null;
  prevMade: number | null;
  lastAt: string | null;
  status: string;
  partDrawingFileId: number | null;
  /** First (cutting) operation of the route: offcut / short end can be recorded. */
  isCut: boolean;
  /** Routed to outside job work after cutting (threading at G.M. Dalui): later stages take only cleared pieces. */
  outside: { process: string; label: string; checkLabel: string; cards: string[]; cleared: number } | null;
  /** Machine of this card operation (QR / card mode lists all stages of a line). */
  machineId: number | null;
  machineCode: string | null;
  /** Pieces ready for this stage (previous stage done less made here). */
  ready: number;
  priority: string | null;
}

export interface DayReport {
  /** = from (kept for older callers). */
  date: string;
  from: string;
  to: string;
  orderId: number | null;
  machines: { machineCode: string; operation: string; plannedPcs: number; plannedKg: number | null; madePcs: number; madeKg: number | null; firstAt: string | null; lastAt: string | null; idleGapMin: number; entries: number }[];
  entries: { id: number; at: string; date: string | null; shift: string | null; machineCode: string; cardNo: string | null; markNo: string | null; operation: string; qty: number; unplanned: boolean; mapStatus: string | null; remark: string | null; by: string | null; operator: string | null; source: string | null; photoKey: string | null; device: string | null }[];
  cards: { cardNo: string; status: string; ops: { operation: string; planned: number; made: number; balance: number }[]; barsUsed: number; barsConsumed: number; scrapPct: number }[];
  orders: { poNumber: string; markNo: string; bomLineId: number | null; planned: number; cut: number; lastOp: number; status: string }[];
}

export interface ExceptionRow {
  id: number;
  kind: string;
  createdAt: string;
  machineCode: string | null;
  operation: string | null;
  cardNo: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  pieces: number;
  remark: string | null;
  status: string;
}

// ---------------------------------------------------------------- entry list / mapping (M14 msg 3-4)

export interface EntryListRow {
  id: number;
  date: string;
  shift: string | null;
  machineCode: string;
  operation: string;
  cardNo: string | null;
  orderId: number | null;
  poNumber: string | null;
  markNo: string | null;
  sectionLabel: string | null;
  lengthMm: number | null;
  qty: number;
  wtKg: number | null;
  /** OLD_STOCK | NEW_BAR */
  source: string | null;
  operatorName: string | null;
  remark: string | null;
  photoKey: string | null;
  enteredBy: string | null;
  enteredAt: string | null;
  splitGroup: string | null;
  mapNote: string | null;
  /** CARD = production_entry (card-based), OLD = earlier daily_production_entries. */
  origin: 'CARD' | 'OLD';
  /** CARD on a card line, MANUAL to be mapped, MAPPED (manual entry mapped), OTHER not planned. */
  status: 'CARD' | 'MANUAL' | 'MAPPED' | 'OTHER';
}

export interface EntryList {
  filters: { from: string; to: string; machineId: number | null; orderId: number | null };
  rows: EntryListRow[];
  totals: { date: string; machineCode: string; entries: number; pieces: number; mt: number; kgMissing: boolean }[];
  /** Stage-wise done / pending per mark of the order (order filter only). */
  marks: MarkStageRow[] | null;
  /** Cutting done vs BOM per mark (all entries of the order, incl. earlier ones; order filter only). */
  oldProgress: { markNo: string; sectionKey: string | null; lengthMm: number | null; required: number; done: number; pending: number; manual: number }[] | null;
  unmapped: number;
}

export interface UnmappedEntry {
  id: number;
  date: string;
  shift: string | null;
  machineCode: string;
  operation: string;
  orderId: number | null;
  poNumber: string | null;
  manualMarkNo: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qty: number;
  remark: string | null;
  operatorName: string | null;
  enteredBy: string | null;
  photoKey: string | null;
  bomLoaded: boolean;
  suggestion: string | null;
  cardLines: { cardLineId: number; cardNo: string; poNumber: string; markNo: string; cutLengthMm: number; sectionLabel: string; planned: number; why: string }[];
  bomLines: { bomLineId: number; markNo: string; section: string | null; lengthMm: number | null; qty: number; suggested: boolean }[];
}
