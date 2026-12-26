import type { SmRow } from '@/lib/planning/stockMissing';
import type { CutTag } from '@/lib/planning/dailyPlan';
import type { HoleSources } from '@/lib/planning/cutNextStep';
import type { JobAllocation } from '@/lib/planning/jobAllocation';

// Client-safe types of Daily Plan -> production card -> entry (Puja build guide 01-12-2026). No money / rates.

export interface BarStock {
  lengthMm: number;
  nos: number;
  /** Bars already on open daily plans (draft / released). */
  onPlans: number;
  available: number;
  /** reserved new bar / old stock / offcut */
  source: string;
  /** Store bars of this length reserved against an order's indent (IND-<order>-…) – only that order may plan them (Puja 20-12-2026). */
  reservedBy?: { orderId: number; nos: number }[];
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
  draftBomRows: DraftBomInfo[];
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
  /** Pieces done at the last in-house stage of their own card (finishedPieces) = ready for galvanising OUT, sent ones included. */
  finishedNos?: number;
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
  /** Job allocation of this stage (Puja 07-12-2026): In-house / Contractor; null = not set. */
  job: JobAllocation | null;
}

export interface CardLineView {
  id: number;
  /** Draft plans: why the mark's drawing validation holds the release (markGates), null = clear / not checked. */
  drawingGate?: string | null;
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
  /** Rule 216: "Reference: combined drawing <no.>" when the line's part drawing file is a combined drawing (its link opens the mark's per-mark sheet). */
  partDrawingRef?: string | null;
  approvedDrawingNo: string | null;
  /** Approved drawing of the line's Drawing No. (latest approved revision); state != AVAILABLE = "Approved drawing not available". */
  approved: { drawingNo: string | null; revision: string | null; ref: string | null; href: string | null; state: 'AVAILABLE' | 'AWAITING_FILE' | 'MISSING'; /** Grandfather of rule 210: "confirmed by validation: …" / "approved reference of released card …". */ confirmed?: string | null };
  route: { op: string; label: string }[];
  routeSource: string | null;
  routeHold: string | null;
  /** THREADING = outside job-work card (G.M. Dalui) after cutting. */
  outsideProcess: string | null;
  /** Hole data of the mark on record (part drawing / drawing features / routing) for the next step against each cut (Puja 10-12-2026). */
  holeSources: HoleSources | null;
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
  /** Material / location / received from of the card's bars (Puja 21-12-2026); null = card made before. */
  material: { material: string; location: string; receivedFrom: string } | null;
  pieces: number;
  status: string;
  /** Admin override to release without an approved drawing (who, when, reason). */
  drawingOverride: { by: string | null; at: string; reason: string | null } | null;
  /** Last double check of a draft card (rules + 2 AI readers), with the reason when held. */
  doubleCheck?: { result: string; text: string; at: string } | null;
  /** Check mark on the card (null = not checked yet). */
  validated: { by: string | null; at: string; note: string | null } | null;
  lines: CardLineView[];
  ops: CardOpView[];
  /** Job allocation columns exist on the server (migration 20261212090100_card_job_allocation). */
  jobSetUp: boolean;
}

export interface PlanView {
  id: number;
  planNo: string;
  planDate: string;
  status: string;
  createdBy: string | null;
  releasedBy: string | null;
  releasedAt: string | null;
  /** Old plans: released by an Admin without the card validation (reason logged). */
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
  /** Order of the card line (BOM chip, Puja 10-12-2026). */
  orderId?: number;
  poNumber: string;
  markNo: string;
  /** Part No. (4P-5 / BO-n / JB-n) shown next to the mark when set. */
  partNo: string | null;
  partCode: string | null;
  sectionLabel: string;
  cutLengthMm: number;
  operation: string;
  opLabel: string;
  /** The mark's own route on the card line (cutting first, stage order) – Stage entry shows it per line item (backlog 3.4). */
  route?: { op: string; label: string }[];
  routeSource?: string | null;
  plannedPcs: number;
  made: number;
  balance: number;
  prevOp: string | null;
  prevMade: number | null;
  lastAt: string | null;
  status: string;
  partDrawingFileId: number | null;
  /** Rule 216: "Reference: combined drawing <no.>" when the line's part drawing file is a combined drawing (its link opens the mark's per-mark sheet). */
  partDrawingRef?: string | null;
  /** Approved drawing of the line (Puja 07-12-2026: every factory line at every stage gets the link). */
  approved: { drawingNo: string | null; revision: string | null; ref: string | null; href: string | null; state: 'AVAILABLE' | 'AWAITING_FILE' | 'MISSING'; /** Grandfather of rule 210: "confirmed by validation: …" / "approved reference of released card …". */ confirmed?: string | null } | null;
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
  /** Mark priority at this stage (mark_stage_priority, 1 = highest), null = none – "P1" badge, listed first. */
  markPriority: number | null;
  /** Card operation id + its job allocation (pre-fills "Production done by"). */
  cardOpId: number;
  job: JobAllocation | null;
}

export interface DayReport {
  /** = from (kept for older callers). */
  date: string;
  from: string;
  to: string;
  orderId: number | null;
  machines: { machineCode: string; operation: string; plannedPcs: number; plannedKg: number | null; madePcs: number; madeKg: number | null; /** Pieces made with no known weight (not in madeKg). */ noWtPcs: number; firstAt: string | null; lastAt: string | null; idleGapMin: number; entries: number }[];
  entries: { id: number; at: string; date: string | null; shift: string | null; machineCode: string; cardNo: string | null; markNo: string | null; operation: string; qty: number; unplanned: boolean; mapStatus: string | null; remark: string | null; by: string | null; operator: string | null; source: string | null; photoKey: string | null; device: string | null }[];
  cards: { cardNo: string; status: string; ops: { operation: string; planned: number; made: number; balance: number }[]; barsUsed: number; barsConsumed: number; scrapPct: number }[];
  orders: { orderId: number; poNumber: string; markNo: string; bomLineId: number | null; planned: number; cut: number; lastOp: number; status: string }[];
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
  cardLines: { cardLineId: number; cardNo: string; /** Rule 241: shown as WO-<orderId>. */ orderId: number; poNumber: string; markNo: string; cutLengthMm: number; sectionLabel: string; planned: number; why: string }[];
  bomLines: { bomLineId: number; markNo: string; section: string | null; lengthMm: number | null; qty: number; suggested: boolean }[];
}

// ---------------------------------------------------------------- plan from received material (Puja 06-12-2026)

/** One BOM row with an issue (flag text from the BOM check). */
export interface BomIssueRow {
  pieceId: number;
  rowNo: number;
  markNo: string | null;
  section: string | null;
  lengthMm: number | null;
  qty: number | null;
  issues: string;
}

/** An order whose latest BOM is not validated ("BOM not validated" tab / Provisional plan). */
export interface DraftBomInfo {
  orderId: number;
  poNumber: string;
  client: string | null;
  deliveryDue: string | null;
  kg: number | null;
  uploadId: number | null;
  status: string;
  /** Rows with an issue flag (validation then needs an Admin + note). */
  flaggedRows: number;
  issues: BomIssueRow[];
}

export interface ReceiptPlanLine {
  orderId: number;
  poNumber: string;
  markNo: string;
  lengthMm: number;
  pcs: number;
  kg: number | null;
  /** e.g. "Offcut use – WO-29 <mark> (no indent yet)" (works order no., rule 241). */
  tag: string | null;
}

/** One order + section + bar length of the combined plan (= one card). */
export interface ReceiptPlanGroup {
  key: string;
  orderId: number;
  poNumber: string;
  sectionKey: string;
  sectionLabel: string;
  barLengthMm: number;
  bars: number;
  pieces: number;
  kg: number | null;
  scrapPct: number;
  patterns: { cuts: number[]; bars: number; scrapPct: number }[];
  lines: ReceiptPlanLine[];
  provisional: boolean;
}

export interface ReceiptPlanOrder {
  orderId: number;
  poNumber: string;
  client: string | null;
  deliveryDue: string | null;
  priority: string;
  /** RECEIPT = material came for it; OFFCUT = MC received, no indent yet (offcuts only); APPROVED = Puja approved. */
  role: 'RECEIPT' | 'OFFCUT' | 'APPROVED';
  bomStatus: string;
  uploadId: number | null;
  provisional: boolean;
  flaggedRows: number;
  issues: BomIssueRow[];
  pieces: number;
  bars: number;
  kg: number | null;
  heldMarks: string[];
}

export interface ReceiptLotRow {
  lotId: number;
  receiptNo: string;
  receiptDate: string;
  supplier: string | null;
  /** Order the receipt is against (shown as its works order no., rule 241). */
  orderId: number;
  poNumber: string;
  sectionKey: string;
  section: string;
  orderedLengthMm: number;
  measuredLengthMm: number;
  nos: number;
  lengthStatus: string;
  decision: string;
  cls: 'OK' | 'DECIDED' | 'WAITING' | 'REJECTED';
  shares: string;
}

/** Pieces of other orders that could use spare bars – only with Puja's approval. */
export interface ApprovalNeed {
  orderId: number;
  poNumber: string;
  sectionKey: string;
  sectionLabel: string;
  barLengthMm: number;
  bars: number;
  pcs: number;
  kg: number | null;
  marks: { markNo: string; bomPieceId: number; pcs: number; kg: number | null }[];
}

export interface ReceiptPlanPreview {
  vendorId: number | null;
  vendorName: string | null;
  from: string;
  to: string;
  planDate: string;
  receipts: number;
  lots: ReceiptLotRow[];
  orders: ReceiptPlanOrder[];
  groups: ReceiptPlanGroup[];
  needsApproval: ApprovalNeed[];
  /** Approval requests of this plan date + filter (pending / decided). */
  requests: { id: number; status: string; summary: string }[];
  warnings: string[];
  vendors: { id: number; name: string }[];
}

/** Received lots waiting for a decision (Flags to Puja), with the short-bar suggestion. */
export interface LotDecisionRow {
  lotId: number;
  receiptNo: string;
  receiptDate: string;
  supplier: string | null;
  poNumber: string;
  orderId: number;
  section: string;
  orderedLengthMm: number;
  measuredLengthMm: number;
  nos: number;
  wtKg: number | null;
  lengthStatus: string;
  decision: string;
  reason: string | null;
  fits: { orderId: number; poNumber: string; markNo: string; lengthMm: number; perBar: number; open: number; wastePct: number }[];
}
