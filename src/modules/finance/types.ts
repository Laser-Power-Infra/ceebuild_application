// Financial module – client-safe types (Puja Agarwal, 01-12-2026).
import type { AgeBucket, PayableGroup } from '@/lib/finance/ageing';
import type { RollUpRow, VaFlag } from '@/lib/finance/profit';
import type { JobRecon, PurchaseRecon, ReconSettingsInput } from '@/lib/finance/reconcile';

/** One number behind a figure: a Tally voucher line or an app entry, with the link to open it. */
export interface DrillItem {
  date: string;
  ref: string;
  party: string | null;
  amount: number;
  kg: number | null;
  note: string | null;
  href: string | null;
  source: string;
}

export const HEAD_KEYS = ['RM', 'OLD_MATERIAL', 'GALV', 'FAB_LABOUR', 'OVERHEAD', 'FREIGHT_IN', 'FREIGHT_OUT', 'TESTING', 'OTHER_PURCHASE', 'REWORK', 'INTEREST', 'BANK_CHARGES', 'BANK_INTEREST'] as const;
export type HeadKey = (typeof HEAD_KEYS)[number];
export const HEAD_LABEL: Record<HeadKey, string> = {
  RM: 'Raw material (Tally purchase via indent / PO + stock issues at weighted average)',
  OLD_MATERIAL: 'Old material at scrap value (+ taken from another order, − given to another order)',
  GALV: 'Galvanizing & job work (Tally job-work charges via galv challan)',
  FAB_LABOUR: 'Fabrication labour (contractor rate × kg / pieces / holes / cuts / weld m produced)',
  OVERHEAD: 'Consumables & factory overhead (Rs/kg of the month)',
  FREIGHT_IN: 'Freight in',
  FREIGHT_OUT: 'Freight out',
  TESTING: 'Testing (NABL, inspection)',
  OTHER_PURCHASE: 'Other purchases booked to the order (bought-out, N&B …)',
  REWORK: 'Rework (job work, transport)',
  INTEREST: 'Interest (cost × days blocked × rate)',
  BANK_CHARGES: 'Bank / BG / LC charges (allocated to the order)',
  BANK_INTEREST: 'Actual interest / discounting booked to the order',
};

export interface CostHead {
  key: HeadKey;
  label: string;
  /** null = not known ("–"); see note. */
  amount: number | null;
  source: string;
  note: string | null;
  items: DrillItem[];
}

/** A value that may be missing because a Tally report is not loaded. */
export interface Fig {
  value: number | null;
  note: string | null;
}

export interface OrderProfit {
  orderId: number;
  poNumber: string;
  client: string | null;
  project: string | null;
  asOf: string;
  /** Tally reports this order's figures need that are empty, e.g. ["T01", "T05"]. */
  tallyMissing: string[];
  /** Other inputs missing (contractor rate, overhead Rs/kg …). */
  incomplete: string[];
  poValue: number | null;
  billed: Fig;
  collected: Fig;
  billedItems: DrillItem[];
  collectedItems: DrillItem[];
  heads: CostHead[];
  /** Sum of the heads, null while any head is unknown. */
  actualCost: number | null;
  /** Sum of the heads that are known (for reference while incomplete). */
  knownCost: number;
  interestToDate: number | null;
  /** Bank / BG / LC charges + actual interest allocated to the order (acc_bank_charges). */
  bankCharges: number;
  estimateToComplete: number;
  projectedCost: number | null;
  costOfDispatched: number | null;
  earnedProfit: number | null;
  projectedProfit: number | null;
  earnedVaPct: number | null;
  projectedVaPct: number | null;
  quotedVaPct: number | null;
  minVaPct: number;
  flag: VaFlag | null;
  kg: { planned: number; produced: number; dispatched: number };
  receivable: Fig;
  payable: Fig;
  /** The app's own cost-progress estimate (Costing Master rates on app entries; not Tally). */
  appEstimate: { costToDate: number; interestToDate: number; net: number; netPct: number | null };
  collection: { date: string; basis: string };
  trend: { month: string; billed: number; cost: number; collected: number; profit: number }[];
}

export interface FinanceOverview {
  asOf: string;
  tally: { code: string; label: string; rows: number; from: string | null; to: string | null; lastAt: string | null }[];
  tallyMissing: string[];
  orders: (Pick<OrderProfit, 'orderId' | 'poNumber' | 'client' | 'project' | 'poValue' | 'actualCost' | 'knownCost' | 'costOfDispatched' | 'earnedProfit' | 'projectedProfit' | 'earnedVaPct' | 'projectedVaPct' | 'quotedVaPct' | 'flag' | 'interestToDate' | 'bankCharges' | 'incomplete' | 'tallyMissing'> & { billed: number | null; collected: number | null; appNet: number })[];
  rollups: { project: RollUpRow[]; client: RollUpRow[]; company: RollUpRow[] } | null;
  rollupNote: string | null;
  trend: { month: string; billed: number; cost: number; collected: number; profit: number }[];
  minVaPct: number;
}

export interface OutstandingRow {
  id: string;
  party: string;
  billRef: string;
  billDate: string | null;
  dueDate: string | null;
  amount: number;
  overdueDays: number;
  bucket: AgeBucket;
  orderId: number | null;
  poNumber: string | null;
  href: string | null;
}
export interface ReceivableRow extends OutstandingRow {
  retention: number | null;
  expectedCollection: string | null;
}
export interface PayableRow extends OutstandingRow {
  group: PayableGroup;
  supplierPoRef: string | null;
}
export interface AgeingView {
  total: number;
  overdue: number;
  dueSoon: number;
  buckets: Record<AgeBucket, number>;
}
export interface ReceivablesSummary {
  loaded: boolean;
  note: string | null;
  asOnDate: string | null;
  ageing: AgeingView;
  rows: ReceivableRow[];
  byClient: { client: string; amount: number; overdue: number; retention: number; bills: number }[];
  byOrder: { orderId: number | null; poNumber: string | null; client: string; amount: number; overdue: number }[];
}
export interface PayablesSummary {
  loaded: boolean;
  note: string | null;
  asOnDate: string | null;
  ageing: AgeingView;
  rows: PayableRow[];
  byGroup: { group: PayableGroup; label: string; amount: number; overdue: number; bills: number }[];
  next7: PayableRow[];
}

// ---- Reconciliation (Puja 01-12-2026 "Key checks")
/** One row behind an exception (app line / challan, Tally voucher line), with its link. */
export interface ReconDrill {
  side: 'APP' | 'TALLY';
  label: string;
  date: string | null;
  party: string | null;
  qty: number | null;
  rate: number | null;
  amount: number | null;
  href: string | null;
  order: string | null;
}
export interface ReconView {
  asOf: string;
  settings: ReconSettingsInput;
  loaded: { T05: boolean; T06: boolean; T01?: boolean };
  purchase: PurchaseRecon | null;
  jobwork: JobRecon | null;
  /** Tally sales vs app invoices / dispatches (user 05-12-2026; read only). */
  sales?: { matched: number; mismatches: import('@/lib/finance/reconcile').SalesMismatch[]; links?: import('@/lib/finance/reconcile').ReconLink[] } | null;
  /** Saved Tally links by status (null = table not set up yet). */
  linkCounts?: Record<string, number> | null;
  /** Keys: "A:<indent line id>" / "A:G:<id>" / "A:O:<id>" / "T:<tl table>:<id>". */
  drill: Record<string, ReconDrill>;
  /** Latest remark per exception key. */
  notes: Record<string, { status: string; remark: string; by: string | null; at: string }>;
}
