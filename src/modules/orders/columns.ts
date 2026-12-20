import type { DataColumn } from '@/components/data-table/types';

export interface OrderRow {
  id: number;
  poNumber: string;
  poDate: string | null;
  docketNo: string | null;
  client: string | null;
  state: string | null;
  projectRef: string | null;
  project: string | null;
  endClient: string | null;
  scheme: string | null;
  utility: string | null;
  quotedMt: number | null;
  bomMt: number | null;
  dispatchedMt: number | null;
  /** Made (cut + from stock, capped at BOM qty) and balance to dispatch, MT (Puja 20-12-2026). */
  madeMt: number | null;
  balanceMt: number | null;
  deliveryDue: string | null;
  billedRs: number | null;
  collectedRs: number | null;
  outstandingRs: number | null;
  status: string;
  /** PO | REWORK (Puja 30-11). */
  orderType: string;
  /** Rework order: the parent PO no. */
  parentPo: string | null;
}

export interface OrdersMeta {
  quotedMt: number;
  bomMt: number;
  dispatchedMt: number;
  billedRs: number;
  collectedRs: number;
  outstandingRs: number;
}

/** M15: BOM/drawing waits for the client; set on the order (hold flag), shown instead of the BOM steps. */
export const HOLD_STATUS = 'BOM/drawing on hold – awaiting client confirmation';

/** Rework order (Puja 30-11) before production / inspection / dispatch: its own status (rework_orders.status). */
export const REWORK_ORDER_STATUS: Record<string, string> = {
  AWAITING_RETURN: 'Rework – awaiting return',
  MATERIAL_RECEIVED: 'Rework – material received',
  IN_REWORK: 'Rework – in rework',
  REWORK_DONE: 'Rework – done',
  DISPATCHED: 'Rework – dispatched back',
  CLOSED: 'Rework – closed',
  CANCELLED: 'Rework – cancelled',
};
export const REWORK_ORDER_STATUSES: readonly string[] = Object.values(REWORK_ORDER_STATUS);

/** Order lifecycle, in sequence (derived in SQL: src/modules/orders/server/query.ts). */
export const ORDER_STATUSES = [
  'PO received',
  'Rework – awaiting return',
  'Rework – material received',
  'Rework – in rework',
  'Rework – done',
  HOLD_STATUS,
  'BOM uploaded',
  'BOM correct',
  'RM indented',
  'RM received',
  'In production',
  'Stage inspected',
  'At galvanising',
  'Galvanised',
  'Inspected',
  'DI issued',
  'Part dispatched',
  'Dispatched',
  'Billed',
  'Closed',
  'Cancelled',
  'Short-closed',
  'Superseded',
  'Supply history (from Tally)',
  'Rework – dispatched back',
  'Rework – closed',
  'Rework – cancelled',
] as const;
/** Statuses that are out of open orders, pipeline MT, flags and the daily alert. */
// Supply history (from Tally) = an old PO made from the Tally sales: fully supplied, closed (fix list 1, Puja 06-12-2026).
export const CLOSED_STATUSES: readonly string[] = ['Closed', 'Cancelled', 'Short-closed', 'Superseded', 'Supply history (from Tally)', 'Rework – closed', 'Rework – cancelled'];
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_COLUMNS: DataColumn<OrderRow>[] = [
  { key: 'poNumber', label: 'PO no', kind: 'text', sortable: true, sticky: true, width: 150 },
  { key: 'poDate', label: 'PO date', kind: 'date', sortable: true, width: 120 },
  { key: 'docketNo', label: 'Docket', kind: 'text', sortable: true, filter: true, width: 130 },
  { key: 'client', label: 'Client', kind: 'text', sortable: true, filter: true, width: 300 },
  { key: 'state', label: 'State', kind: 'text', sortable: true, filter: true, width: 120 },
  { key: 'projectRef', label: 'Project ref.', kind: 'text', sortable: true, filter: true, width: 200 },
  { key: 'utility', label: 'Utility', kind: 'text', sortable: true, filter: true, width: 110 },
  { key: 'quotedMt', label: 'Quoted MT', kind: 'number', sortable: true, align: 'right', width: 110 },
  { key: 'bomMt', label: 'BOM MT', kind: 'number', sortable: true, align: 'right', width: 100 },
  { key: 'madeMt', label: 'Made MT', kind: 'number', sortable: true, align: 'right', width: 100 },
  { key: 'dispatchedMt', label: 'Dispatched MT', kind: 'number', sortable: true, align: 'right', width: 120 },
  { key: 'balanceMt', label: 'Balance MT', kind: 'number', sortable: true, align: 'right', width: 110 },
  { key: 'deliveryDue', label: 'Delivery due', kind: 'date', sortable: true, width: 120 },
  { key: 'billedRs', label: 'Billed (Rs)', kind: 'number', sortable: true, align: 'right', width: 130 },
  { key: 'collectedRs', label: 'Collected (Rs)', kind: 'number', sortable: true, align: 'right', width: 130 },
  { key: 'outstandingRs', label: 'Outstanding (Rs)', kind: 'number', sortable: true, align: 'right', width: 140 },
  { key: 'status', label: 'Status', kind: 'text', sortable: true, filter: true, width: 140 },
];
