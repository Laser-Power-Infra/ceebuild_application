/** Client-safe types of the Control Tower (src/modules/overview). */

export type FlagSeverity = 'high' | 'medium' | 'low';

export interface OrderFlag {
  orderId: number;
  poNumber: string;
  client: string | null;
  /** Stable code, e.g. GALV_PENDING (see server/flags.ts). */
  code: string;
  severity: FlagSeverity;
  title: string;
  detail: string;
  /** Date the item became overdue (yyyy-mm-dd). */
  since: string | null;
  /** Days overdue (0 when not yet overdue, e.g. a security expiring soon). */
  days: number | null;
  /** Order page tab that fixes it. */
  tab: string;
}

/** Weight (kg) and money (Rs) pipeline of one order or a set of orders. */
export interface Pipeline {
  orderedKg: number;
  cutKg: number;
  galvanisedKg: number;
  inspectedKg: number;
  dispatchedKg: number;
  contractValue: number | null;
  billedRs: number;
  collectedRs: number;
  retentionRs: number;
  outstandingRs: number;
}

export interface OverviewRow {
  id: number;
  poNumber: string;
  poDate: string | null;
  client: string | null;
  docketNo: string | null;
  status: string;
  /** 'Rework' = this is a rework order; 'Has rework' = an open rework order hangs on it (flag, not a stage). */
  rework: string | null;
  daysSincePo: number | null;
  deliveryDue: string | null;
  daysLate: number | null;
  orderedMt: number | null;
  cutMt: number | null;
  galvanisedMt: number | null;
  inspectedMt: number | null;
  dispatchedMt: number | null;
  billedRs: number | null;
  collectedRs: number | null;
  outstandingRs: number | null;
  flags: number | null;
  highFlags: number | null;
  /** Filled in after the SQL page from orderBottlenecks (not sortable). */
  bottleneck: string | null;
  bottleneckDays: number | null;
}

export interface OverviewMeta {
  orderedMt: number;
  dispatchedMt: number;
  /** Outstanding of the orders in the table: Tally T10 per order when loaded, else app invoices less app collections. */
  outstandingRs: number;
  /** Balance MT of the orders in the table: ordered (BOM, else quoted) less dispatched, never below 0 per order. */
  balanceMt?: number;
  /** Orders in the table that have an outstanding amount. */
  outstandingOrders?: number;
  moneySource?: 'Tally' | 'App';
}

export interface OverviewStats {
  openOrders: number;
  pipelineMt: number;
  dispatchedThisMonthMt: number;
  billedRs: number;
  collectedRs: number;
  outstandingRs: number;
  overdueRs: number;
  /** Where billed / collected / outstanding come from (one source for the tiles and the table line). */
  moneySource: 'Tally' | 'App';
  /** Tally T10 "as on" date; null for app data. */
  moneyAsOn: string | null;
  /** Billed / collected are since this date (first Tally voucher). */
  moneyFrom: string | null;
  /** Orders with an outstanding amount, and the part of it not matched to any app order. */
  outstandingOrders: number;
  outstandingUnmatched: number;
  flags: number;
  highFlags: number;
  /** Daily production entries "Manual – to be mapped" (BOM not loaded when entered). */
  unmappedProduction: number;
  /** Drawings for approval submitted to the client and awaiting approval for more than 7 days. */
  approvalOverdue: number;
  /** Orders per status (each order in exactly one, its latest), every status in ORDER_STATUSES order (0 included);
   *  rework orders are not a stage (flag). mt = balance MT (ordered less dispatched, per order never below 0). */
  funnel: { status: string; orders: number; mt: number; orderedMt: number }[];
  /** Ordered MT of the open orders (same basis as the table footer). */
  orderedMt: number;
  /** Billed MT (Tally sales lines in kg / MT; app: dispatched weight of invoiced dispatches); null = not known. */
  billedMt: number | null;
  /** Open rework orders (shown as a flag on the parent order, not a stage). */
  reworkOpen: number;
  /** "Stages total = Open orders" check: open orders whose stage is not one of the shown stages. */
  stageCheck: { stagesOrders: number; stagesMt: number; ok: boolean; offenders: { id: number; po: string; status: string }[] };
}

export interface OrderSummary {
  pipeline: Pipeline;
  flags: OrderFlag[];
  bottleneck: { operation: string; days: number; totalDays: number } | null;
}

export interface AgeingBucket {
  bucket: string;
  invoices: number;
  amount: number;
}

/** A red flag on a master (not on one order), e.g. a stale zinc / steel rate (C2). */
export interface MasterFlag {
  code: string;
  severity: FlagSeverity;
  title: string;
  detail: string;
  /** Page that fixes it. */
  href: string;
  /** Link text (default "Costing Master"); "Fix" for rows that open the Fix screen. */
  action?: string;
}

/** State-wise orders in hand and dispatches (Puja 28-11, msg 6). */
export interface StateSummaryRow {
  /** Order state; null = State missing. */
  state: string | null;
  orders: number;
  openOrders: number;
  /** Open orders: ordered (BOM, else quoted) less dispatched, MT. */
  inHandMt: number;
  dispatchedMt: number;
  dispatchedThisMonthMt: number;
  billedRs: number | null;
}
