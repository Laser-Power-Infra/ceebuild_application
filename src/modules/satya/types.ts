import type { StockGroup, StockTree, ReassignTarget } from '@/lib/satya/stock';
import type { Level, PipelineStage } from '@/lib/satya/stages';
import type { Allocation } from '@/lib/satya/openStock';

export interface SectionListRow {
  key: string;
  group: StockGroup;
  orderId: number | null;
  poNumber: string | null;
  party: string | null;
  markNo: string | null;
  partCode: string | null;
  section: string;
  lengthMm: number | null;
  pcs: number;
  kg: number;
  stage: string;
  marking: string;
  markedPcs: number;
  divertiblePcs: number;
  divertibleKg: number;
  lockedKg: number;
  status: string;
  canGoTo: ReassignTarget[];
  /** Store stock row / cut piece row id for free stock rows. */
  sourceId: number | null;
  note: string | null;
  /** "Cut – not assigned" rows: days since the row was entered (null for other groups). */
  ageDays?: number | null;
  /** Older than CUT_UNASSIGNED_FLAG_DAYS: decide reuse or scrap. */
  aged?: boolean;
  /** Free stock source for the Scrap request (CUT_PIECE = cut_piece_stock, STORE_OFFCUT = rm_store_stock). */
  stockSource?: 'CUT_PIECE' | 'STORE_OFFCUT' | null;
  /** Pending STOCK_SCRAP request id on this row. */
  scrapRequestId?: number | null;
  /** Square bar (keyway bin) – never scrap. */
  keyway?: boolean;
  /** Something to settle on the row (wrong material, delete asked, chosen for an order, to be measured); it stays in its box – no "on hold" stock (Puja 17-12-2026). */
  remark?: string | null;
  /** Since when the material is in stock (YYYY-MM-DD, IST; null = not on record) – src/lib/factory/stockDates.ts. */
  inStockSince?: string | null;
  /** Latest production entry date of the pieces in the row; null for bars / lots / pieces not made by a production entry. */
  lastEntryDate?: string | null;
}

export interface ProgressRow {
  orderId: number;
  poNumber: string;
  party: string;
  deliveryDue: string | null;
  totalMt: number;
  fabricatedMt: number;
  galvanisedMt: number;
  dispatchedMt: number;
  fabricatedPct: number;
  galvanisedPct: number;
  dispatchedPct: number;
  progressPct: number;
  readyNotOfferedMt: number;
  vehicleMt: number;
  vehicleOwn: boolean;
}

export interface ExecLogRow {
  id: number;
  orderId: number;
  poNumber: string | null;
  kind: string;
  loadNo: number | null;
  readyMt: number | null;
  recipient: string | null;
  status: string;
  reason: string | null;
  message: string | null;
  createdAt: string;
  createdByName: string | null;
}

export interface SummaryData {
  money: boolean;
  tree: StockTree;
  rows: SectionListRow[];
  progress: ProgressRow[];
  log: ExecLogRow[];
  pendingReassign: number;
  /** "Cut – not assigned" ageing (stock mail 01-12-2026): flag after this many days, rows over it. */
  cutFlagDays: number;
  cutAged: { rows: number; pcs: number; kg: number };
  settingsPending: string[];
  readyDefinition: string;
  valuation: string;
  canEdit: boolean;
}

export interface ReadyItem {
  key: string;
  orderId: number;
  poNumber: string;
  party: string;
  markNo: string;
  partCode: string | null;
  section: string;
  lengthMm: number | null;
  operation: string | null;
  ready: number;
  unitWtKg: number | null;
  readyKg: number | null;
  note: string | null;
}

export interface StageCardView {
  id: number;
  cardNo: string;
  stage: PipelineStage;
  operation: string | null;
  machineCode: string | null;
  operatorKind: string;
  operatorName: string;
  contractor: string | null;
  status: string;
  cardDate: string;
  planId: number | null;
  galvChallanId: number | null;
  plannedKg: number;
  doneKg: number;
  bill: { kg: number; amountRs: number | null; unpricedKg: number } | null;
  lines: { id: number; orderId: number; poNumber: string; markNo: string; partCode: string | null; section: string | null; lengthMm: number | null; planned: number; done: number; unitWtKg: number | null }[];
}

export interface MachineTodayRow {
  machineId: number;
  code: string;
  name: string;
  operation: string;
  stage: PipelineStage | null;
  plannedKg: number;
  madeKg: number;
  pct: number | null;
  level: Level;
  capacityKg: number | null;
  loadKg: number;
  capacityPct: number | null;
  capacityLevel: Level;
}

export interface AttentionItem {
  kind: string;
  text: string;
  href: string | null;
}

export interface ProductionData {
  /** comingKg / comingAfter (Puja 07-12-2026): pieces on cards still to reach the stage, and the stage they wait for (the card to make next). */
  pipeline: { key: PipelineStage; label: string; kg: number; items: number; comingKg: number; comingAfter: string | null }[];
  /** Share of the open MT at each shop stage (Puja 06-12-2026). */
  share: import('@/lib/satya/stageShare').StageShare;
  machines: MachineTodayRow[];
  attention: AttentionItem[];
  cards: StageCardView[];
  money: boolean;
  canEdit: boolean;
}

export interface StagePlanData {
  stage: PipelineStage;
  items: ReadyItem[];
  machines: { id: number; code: string; name: string; operation: string; loadKg: number; capacityKg: number | null; capacityPct: number | null; level: Level }[];
  contractors: { id: number; name: string; ratePerKg: number | null }[];
  galvanisers: { id: number; name: string }[];
  operators: string[];
  startNow: { summary: { mt: number; orders: number; kg: number }; allocations: Allocation[] } | null;
  cutting: { sectionKey: string; label: string; openPieces: number; openKg: number | null; orders: string[]; bars: { lengthMm: number; available: number; source: string }[] }[];
}

export interface OpenStockData {
  summary: { mt: number; orders: number; kg: number };
  allocations: (Allocation & { sourceLabel: string; priorityRank?: number })[];
  /** Cut allowance per cut (mm, Satya settings) – cutting pattern of the SAT-05 list. */
  allowanceMm?: number;
  pending: { id: number; orderId: number; poNumber: string; markNo: string; pcs: number; kg: number | null; status: string; requestId: number | null; verificationPending: boolean; nablOpen: boolean; grade: string | null; heatNo: string | null; sourceKind: string; sourceLengthMm: number; bars: number }[];
  cutPieces: { id: number; section: string; grade: string | null; lengthMm: number; pcs: number; partCode: string | null; markNo: string | null; heatNo: string | null; nablOpen: boolean; verificationPending: boolean; location: string | null }[];
}
