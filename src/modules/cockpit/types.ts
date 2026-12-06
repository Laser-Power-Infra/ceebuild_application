/** Client-safe types of the Home cockpit (Puja 01-12-2026, msgs 10-12). */
import type { ForecastStage, RiskStatus } from '@/lib/cockpit/forecast';
import type { ReadinessRiskRow } from '@/lib/cockpit/deliveryRisk';

export type { ReadinessRiskRow };

/** One KPI tile. value null = source not loaded (shown "–" with the reason as tooltip). */
export interface CockpitKpi {
  key: string;
  label: string;
  value: number | null;
  unit: 'MT' | 'Rs' | '%' | 'count';
  /** Second line, e.g. "Rs 12,34,000" for pending orders or "overdue Rs 4,00,000". */
  sub?: string | null;
  /** Tooltip: the source, or why it is missing. */
  hint: string;
  tone?: 'red' | 'amber' | 'green' | null;
  money?: boolean;
  /** VA tile: the floor drawn on the ring (Costing Master VA_FLOOR_PCT, else MIN_VA_PCT). */
  floor?: number | null;
  /** Date of the data (yyyy-mm-dd): Tally "as on" date, else today for live app data. */
  asOf?: string | null;
  /** Second figure (order book: open value Rs). */
  value2?: number | null;
}

export type Tone = 'red' | 'amber' | 'grey';

/** Panel 1 – "Actions to be taken (by me)". */
export interface ActionItem {
  key: string;
  orderId: number | null;
  /** PO no / docket shown in the Order column. */
  order: string;
  client: string | null;
  /** Verb first: Approve / Decide / Send / Reply / Arrange ... */
  action: string;
  detail: string;
  due: string | null;
  daysOverdue: number;
  tone: Tone;
  href: string;
  button: string;
  source: string;
  /** Carries Rs amounts (hidden for roles without money.view). */
  money?: boolean;
}

/** Panel 2 – "Follow-ups required (others owe us)". */
export interface FollowUpItem {
  key: string;
  orderId: number | null;
  order: string;
  who: string;
  /** Client / Supplier / Galvanizer / Satya / Vendor / Accounts / App team. */
  whoType: string;
  /** CLIENT / VENDOR / RECEIVABLE / PAYABLE / INTERNAL (src/lib/cockpit/followupCategory.ts). */
  category: string;
  what: string;
  sentOn: string | null;
  daysPending: number | null;
  lastFollowUp: string | null;
  followUps: number;
  /** No response within N working days of the last follow-up (or of sending). */
  flagged: boolean;
  email: string | null;
  phone: string | null;
  /** Gmail thread (opened instead of a blank mail when known). */
  threadUrl: string | null;
  href: string;
  /** Draft text for the mail / WhatsApp. */
  subject: string;
  message: string;
}

/** Panel 3 – "Deliveries at risk". */
export interface DeliveryRisk {
  key: string;
  orderId: number;
  order: string;
  client: string | null;
  lot: string;
  due: string | null;
  forecast: string;
  slipDays: number | null;
  status: RiskStatus;
  stage: ForecastStage | null;
  steps: { stage: ForecastStage; days: number; end: string; note: string }[];
  /** Latest issued indent (for the supplier promised date input), if any. */
  indentId: number | null;
  rmPromisedDate: string | null;
}

export interface OrderBoardRow {
  orderId: number;
  po: string;
  client: string | null;
  stage: string;
  nextAction: string;
  /** Who does the next step (Puja 06-12-2026). */
  nextOwner: string;
  balanceMt: number | null;
  due: string | null;
  daysLate: number | null;
  vaQuoted: number | null;
  vaActual: number | null;
  /** Where VA % actual comes from: the finance module (Tally) or the PO-progress estimate. */
  vaSource: 'Tally' | 'estimate' | null;
}

export interface FactoryMachine {
  machineCode: string;
  operation: string;
  plannedPcs: number;
  madePcs: number;
  plannedKg: number | null;
  madeKg: number | null;
  pct: number | null;
}

export interface FactoryToday {
  date: string;
  machines: FactoryMachine[];
  bottleneck: string | null;
  /** Average daily output (kg/day) used by the forecast and where it came from. */
  avgDailyKg: number | null;
  avgSource: string;
}

export interface CockpitSettingsView {
  rmDefaultDays: number;
  defaultDailyKg: number;
  galvDefaultDays: number;
  inspectionNoticeWd: number;
  inspectionVisitDays: number;
  dispatchDays: number;
  amberDays: number;
  actionAmberDays: number;
  followupFlagWd: number;
  outputWindowDays: number;
  /** Production priority LOW when forecast is more than this many days before due (Daily Plan). */
  priorityLowSlackDays: number;
  /** Home tiles: data older than this many days shows its "as of" date in amber (Puja 06-12-2026). */
  dataStaleDays: number;
}

export interface CockpitData {
  today: string;
  money: boolean;
  kpis: CockpitKpi[];
  actions: ActionItem[];
  followUps: FollowUpItem[];
  deliveries: DeliveryRisk[];
  /** Delivery risk card (03-12-2026 r4): projected readiness after the committed / latest completion date, worst first. */
  readinessRisk: ReadinessRiskRow[];
  /** Open orders without a delivery due date (not forecast). */
  noDueDate: number;
  board: OrderBoardRow[];
  factory: FactoryToday;
  /** Receivable per Tally ledger, group companies apart (money roles; null when T10 is not loaded). */
  receivableSplit?: import('@/lib/finance/receivableSplit').ReceivableSplit | null;
  /** Monthly billed / collected (Tally T01 / T09), oldest first; null when not loaded or not Admin. */
  trend?: { month: string; billed: number; collected: number }[] | null;
  settings: CockpitSettingsView;
  /** Sources that failed to load (shown as a note, never breaks the page). */
  warnings: string[];
}

export interface PendingOrderRow {
  key: string;
  source: 'App' | 'Legacy' | 'App + legacy';
  orderId: number | null;
  po: string;
  client: string | null;
  project: string | null;
  poDate: string | null;
  plannedMt: number;
  /** Executed MT (Puja 06-12-2026): Tally sales invoices mapped to the order (+ dispatches before Tally data starts). */
  dispatchedMt: number;
  /** Where the executed figure comes from (Tally invoices / … / Tally sales not loaded). */
  executedSource: string;
  /** Taxable value of the mapped Tally invoices (null = Tally sales not loaded / legacy order). */
  executedValue: number | null;
  /** Material out (app dispatch entries / legacy sheet) – checked against the bills on Unbilled dispatch. */
  outMt: number;
  balanceMt: number;
  stage: string;
  deliveryDate: string | null;
  daysOverdue: number | null;
  /** Legacy planning lines dropped as repeats (same planning no + mark + length + pcs). */
  duplicateLines: number;
}
