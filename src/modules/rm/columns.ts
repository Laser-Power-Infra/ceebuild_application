import type { DataColumn } from '@/components/data-table/types';
import type { BarPattern, IndentLine, PlanComparison, ReplanResult, CutSettings } from '@/lib/planning/cutting';

// LEGACY (Puja 06-12-2026): old indent of a closed contract, auto-created from the register – a record only, never pending.
export const INDENT_STATUSES = ['DRAFT', 'ISSUED', 'CANCELLED', 'LEGACY'] as const;
export type IndentStatus = (typeof INDENT_STATUSES)[number];
/** Lot decision per size lot (Puja 28-11): set by the auto-mapping, Admin can override. DEBIT_NOTE = older entries. */
// VENDOR_HOLD (Puja 06-12-2026): over-length / short lot waiting for the vendor's reply – kept by the re-mapping like an override.
export const LOT_DECISIONS = ['PENDING', 'ACCEPTED', 'ACCEPTED_REPLANNED', 'REJECTED', 'DEBIT_NOTE', 'VENDOR_HOLD', 'DELETED'] as const;
export type LotDecision = (typeof LOT_DECISIONS)[number];
/** Decisions an Admin can set by override. */
export const OVERRIDE_DECISIONS = ['ACCEPTED', 'ACCEPTED_REPLANNED', 'REJECTED'] as const;
export const DECISION_LABELS: Record<LotDecision, string> = {
  PENDING: 'Received – pending mapping',
  ACCEPTED: 'Accept',
  ACCEPTED_REPLANNED: 'Accept – re-planned',
  REJECTED: 'Reject (whole lot)',
  DEBIT_NOTE: 'Accepted on debit note',
  VENDOR_HOLD: "On hold – vendor's reply",
  // Puja 07-12-2026: entry delete approved – kept for the audit, 0 bars / kg.
  DELETED: 'Deleted (approved)',
};
/** Share of a received lot per order (rm_lot_allocations; null order = Free stock). */
export interface LotAllocShare {
  orderId: number | null;
  poNumber: string | null;
  bars: number;
  kg: number;
  /** INDENT / PRIORITY / MANUAL / FREE */
  basis: string;
}
export const ALLOC_BASIS_LABELS: Record<string, string> = { INDENT: 'Indent line', PRIORITY: 'By priority', MANUAL: 'Re-allocated', FREE: 'Free stock', COUNTED: 'Counted on indent' };
/** Decisions whose bars feed the cutting plan. */
export const USABLE_DECISIONS = ['ACCEPTED', 'ACCEPTED_REPLANNED', 'DEBIT_NOTE'] as const;

export interface ReceiptMappingView {
  /** Mapping could not run (e.g. BOM not correct). */
  error: string | null;
  scrapLimitPct: number;
  rejected: { sectionLabel: string; lengthMm: number; nos: number; wtKg: number | null }[];
  debitNotes: { lotId: number; sectionLabel: string; orderedLengthMm: number; measuredLengthMm: number; nos: number; kg: number; amount: number | null }[];
  /** This order's pieces still uncut after all accepted lots. */
  shortfall: { sectionKey: string; sectionLabel: string; markNo: string; lengthMm: number; qty: number }[];
  /** Proposed supplementary indent for the shortfall (exact order lengths, same rules as the main indent). */
  proposed: { sectionLabel: string; barLengthMm: number; lineType: string; forMark: string | null; bars: number; wtKg: number }[];
  proposedWtKg: number;
}
export const LENGTH_STATUS_LABELS: Record<string, string> = { OK: 'OK', SHORT: 'Short', OVER_TOL: 'Over tolerance' };

export interface IndentSettingsSnapshot extends CutSettings {
  confirmed: boolean;
  /** Rule 242 / Puja 11-12-2026: planned on a DRAFT BOM (any Generate path) – never issued. */
  bomDraft?: boolean;
  /** Rule 242: made by the read on arrival (the next auto draft replaces it). */
  autoRead?: boolean;
}

export interface IndentDetail {
  id: number;
  orderId: number;
  indentNo: string;
  kind: 'PRIMARY' | 'SUPPLEMENTARY';
  strategy: 'MIXED' | 'STANDARD' | 'COMMON';
  status: IndentStatus;
  settings: IndentSettingsSnapshot;
  comparison: PlanComparison | null;
  patterns: BarPattern[];
  warnings: string[];
  lines: IndentLineView[];
  /** Section-wise first view, item-wise split, old stock used (Puja 28-11). */
  summary: import('@/lib/planning/indentView').IndentSummary;
  /** Supplier length rule in force now (plan settings). */
  rule: import('@/lib/planning/indentView').SupplierRule;
  order: { orderId: number; poNumber: string; client: string | null };
  /** False for roles without money.view: rates and values are null. */
  money: boolean;
  totalBars: number;
  totalWtKg: number;
  remarks: string | null;
  createdByName: string | null;
  createdAt: string;
  issuedByName: string | null;
  issuedAt: string | null;
  /** Planned on a DRAFT BOM (BOM not validated) – never issued; made again once the BOM is ✓ Correct (Puja 11-12-2026). */
  plannedOnDraftBom?: boolean;
}

export interface IndentLineView extends IndentLine {
  id: number;
  ordered: import('@/lib/planning/indentView').OrderedTo;
  orderedToLabel: string;
  supplier: string;
  status: import('@/lib/planning/indentView').OrderStatus;
  orderedBars: number;
  orderedKg: number;
  /** ordered kg x rate (null without a rate / money hidden). */
  orderValue: number | null;
  receivedBars: number;
  receivedKg: number;
  /** received kg (weighment) x rate. */
  receivedValue: number | null;
  supplyFlag: import('@/lib/planning/indentView').SupplyFlag;
  supplierLengthMm: number;
  overMax: boolean;
  /** Single full-length member above the max bar (Puja 30-11): allowed, flagged. */
  fullLength: boolean;
  /** BOM marks cut from this line's bars. */
  marks: string[];
  orderedByName: string | null;
  orderedAt: string | null;
  /** Vendor master link of the PO line and its delivery date (yyyy-mm-dd). */
  vendorId: number | null;
  deliveryDate: string | null;
}

export interface ReceiptLotView {
  id: number;
  sectionKey: string;
  sectionLabel: string | null;
  orderedLengthMm: number;
  measuredLengthMm: number;
  nos: number;
  /** Lot kg = standard kg (measured length × nos × section master kg/m). */
  wtKg: number | null;
  /** Typed weighbridge kg – information only, shown with its difference to the standard (Puja 06-12-2026). */
  weighedKg?: number | null;
  heatNo: string | null;
  /** No traceable mill TC / NABL report: "NABL TEST TO BE ARRANGED" (QAP 1.2), never a block. */
  nablFlag?: boolean;
  lengthStatus: 'OK' | 'SHORT' | 'OVER_TOL';
  decision: LotDecision;
  autoDecision: LotDecision | null;
  decisionReason: string | null;
  overrideRemark: string | null;
  overrideByName: string | null;
  mapping: import('@/lib/planning/lotMapping').LotMapping | null;
  debitKg: number | null;
  debitAmount: number | null;
  debitNoteNo: string | null;
  remarks: string | null;
  /** Match against the indent line's supplier order (short / excess). */
  orderMatch: { flag: import('@/lib/planning/indentView').SupplyFlag; message: string; orderedTo: string | null } | null;
  /** "Allocated to": orders sharing the lot's bars (Puja 06-12-2026). */
  allocations?: LotAllocShare[];
}

export interface ReceiptView {
  id: number;
  receiptNo: string;
  receiptDate: string;
  supplier: string | null;
  invoiceNo: string | null;
  indentNo: string | null;
  remarks: string | null;
  createdByName: string | null;
  vendorId: number | null;
  vehicleNo: string | null;
  millTc: boolean;
  photos: number;
  lots: ReceiptLotView[];
}

export interface CuttingPlanView {
  id: number;
  createdAt: string;
  createdByName: string | null;
  settings: CutSettings;
  result: ReplanResult;
  supplementaryIndentId: number | null;
  supplementaryIndentNo: string | null;
  /** Receipts/lots changed after this plan was made: re-plan again. */
  stale: boolean;
  /** Production plan: pieces reserved to jobs and pieces cut, per mark (upper case). */
  markProgress: Record<string, { reserved: number; cut: number }>;
  /** GTP kg/m per section (MT columns). */
  sectionKgm: Record<string, number>;
}

/** Options for the receipt form: sections of the BOM + issued indent lines. */
export interface ReceiptOptions {
  sections: { sectionKey: string; label: string }[];
  indents: { id: number; indentNo: string; kind: string; status: string }[];
  orderedLengths: { sectionKey: string; barLengthMm: number }[];
  tolPlusMm: number;
  /** PO no · client (exports / filters). */
  orderLabel: string;
  sectionKgm: Record<string, number>;
  /** PO (indent) lines ordered to a supplier: the lot is received against one of them. */
  poLines: { id: number; indentId: number; sectionKey: string; barLengthMm: number; label: string; vendorId: number | null }[];
}

// ------------------------------------------------------------- cross-order tables

export interface IndentRow {
  id: number;
  orderId: number;
  poNumber: string;
  client: string | null;
  indentNo: string;
  kind: string;
  strategy: string;
  status: string;
  totalBars: number;
  totalMt: number;
  createdAt: string;
  createdByName: string | null;
}

export interface IndentsMeta {
  /** Open indents only: Draft + Issued of live orders (never Legacy / Cancelled – Fix 17, 06-12-2026). */
  totalMt: number;
  /** Legacy indents (old closed contracts) – record only. */
  legacyMt?: number;
  issuedMt: number;
  drafts: number;
}

export const INDENT_COLUMNS: DataColumn<IndentRow>[] = [
  { key: 'indentNo', label: 'Indent no', kind: 'text', sortable: true, sticky: true, width: 130 },
  { key: 'poNumber', label: 'PO no', kind: 'text', sortable: true, filter: true, width: 150 },
  { key: 'client', label: 'Client', kind: 'text', sortable: true, filter: true, width: 200 },
  { key: 'kind', label: 'Kind', kind: 'text', sortable: true, filter: true, width: 130 },
  { key: 'strategy', label: 'Plan', kind: 'text', sortable: true, filter: true, width: 110 },
  { key: 'status', label: 'Status', kind: 'text', sortable: true, filter: true, width: 110 },
  { key: 'totalBars', label: 'Bars', kind: 'number', sortable: true, align: 'right', width: 90 },
  { key: 'totalMt', label: 'MT', kind: 'number', sortable: true, align: 'right', width: 100 },
  { key: 'createdAt', label: 'Created', kind: 'date', sortable: true, width: 120 },
  { key: 'createdByName', label: 'By', kind: 'text', sortable: true, filter: true, width: 140 },
];

export interface LotRow {
  id: number;
  orderId: number;
  poNumber: string;
  client: string | null;
  receiptNo: string;
  receiptDate: string;
  supplier: string | null;
  section: string;
  orderedLengthMm: number;
  measuredLengthMm: number;
  diffMm: number;
  nos: number;
  wtKg: number | null;
  heatNo: string | null;
  lengthStatus: string;
  decision: string;
  debitNoteNo: string | null;
  /** Pending reason / auto-decision reason. */
  decisionReason?: string | null;
  /** "Allocated to" (filled after the page query). */
  allocations?: LotAllocShare[];
}

export interface LotsMeta {
  nos: number;
  wtMt: number;
  shortLots: number;
  rejectedNos: number;
}

export const LOT_COLUMNS: DataColumn<LotRow>[] = [
  { key: 'poNumber', label: 'PO no', kind: 'text', sortable: true, filter: true, sticky: true, width: 150 },
  { key: 'client', label: 'Client', kind: 'text', sortable: true, filter: true, width: 180 },
  { key: 'receiptNo', label: 'Receipt / GRN', kind: 'text', sortable: true, width: 130 },
  { key: 'receiptDate', label: 'Date', kind: 'date', sortable: true, width: 115 },
  { key: 'supplier', label: 'Supplier', kind: 'text', sortable: true, filter: true, width: 160 },
  { key: 'section', label: 'Section', kind: 'text', sortable: true, filter: true, width: 140 },
  { key: 'orderedLengthMm', label: 'Ordered (mm)', kind: 'number', sortable: true, align: 'right', width: 115 },
  { key: 'measuredLengthMm', label: 'Measured (mm)', kind: 'number', sortable: true, align: 'right', width: 120 },
  { key: 'diffMm', label: 'Diff (mm)', kind: 'number', sortable: true, align: 'right', width: 95 },
  { key: 'nos', label: 'Nos', kind: 'number', sortable: true, align: 'right', width: 80 },
  { key: 'wtKg', label: 'Wt (kg)', kind: 'number', sortable: true, align: 'right', width: 100 },
  { key: 'heatNo', label: 'Heat no', kind: 'text', sortable: true, width: 110 },
  { key: 'lengthStatus', label: 'Length', kind: 'text', sortable: true, filter: true, width: 120 },
  { key: 'decision', label: 'Decision', kind: 'text', sortable: true, filter: true, width: 170 },
  { key: 'debitNoteNo', label: 'Debit note', kind: 'text', sortable: true, width: 120 },
  { key: 'allocations', label: 'Allocated to', kind: 'text', width: 260 },
];
