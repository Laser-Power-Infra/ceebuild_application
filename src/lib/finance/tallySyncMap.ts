// Tally sync tool (ceebuild_tally_sync, ceebuild_tally.db) -> app tl_* report rows (Puja 02-12-2026).
// Pure: one sync-DB row in, one importer row (column names of TALLY_REPORTS[code]) out. Mapped by table,
// not by code (the tool's T01 = purchase, the app's T01 = sales). Never reads bank ledger / instrument /
// UTR / account fields. Used by scripts/tally_from_sqlite.ts; tested in tests/tallySyncMap.test.ts.
// (No '@/' imports: the CLI script imports this file.)

import { ewaySourceFields, pickEwayDate, pickEwayNo } from './ewayField';

/** Keys a mapped row may carry that are not table columns: stored only in raw (e-way source fields, fix 15). */
export const RAW_ONLY_KEYS = new Set(['eway_src']);

export type SyncRow = Record<string, unknown>;
export interface SyncMap {
  code: string;
  /** Table or view in the sync DB. */
  table: string;
  /** SNAPSHOT / MASTER rows are not filtered on is_cancelled. */
  kind: 'VOUCHER' | 'SNAPSHOT' | 'MASTER';
  /** Views without their own as_on_date (tl_po_outstanding / tl_so_outstanding) take the last sync date. */
  needsAsOn?: boolean;
  row: (r: SyncRow) => SyncRow;
}

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
export const sumOrNull = (...v: unknown[]) => {
  const n = v.map(num).filter((x): x is number => x !== null && Number.isFinite(x));
  return n.length ? n.reduce((a, b) => a + b, 0) : null;
};
const head = (r: SyncRow, voucherNo: unknown, voucherDate: unknown = r.voucher_date) => ({
  guid: r.guid,
  line_no: r.line_no,
  alter_id: r.alter_id,
  voucher_no: voucherNo,
  voucher_date: voucherDate,
  voucher_type: r.voucher_type,
  narration: r.narration,
});
const snapBill = (r: SyncRow) => ({ as_on_date: r.as_on_date, party_name: r.party_ledger, bill_ref: r.bill_no, bill_date: r.bill_date, due_date: r.due_date, bill_amount: r.bill_amount, pending_amount: r.pending_amount });

export const SYNC_MAP: SyncMap[] = [
  // ---- the 7 loaded since 02-12 ----
  {
    code: 'T01',
    table: 'tl_sales',
    kind: 'VOUCHER',
    row: (r) => ({
      ...head(r, r.invoice_no),
      party_name: r.buyer_ledger,
      party_gstin: r.buyer_gstin,
      order_ref: r.buyer_order_no,
      dispatch_ref: r.delivery_note_no ?? r.dispatch_doc_no,
      item_name: r.stock_item,
      qty: r.weight_kg ?? r.qty_pcs,
      uom: r.weight_kg != null ? 'KG' : r.unit,
      rate: r.rate,
      taxable_value: r.amount,
      tax_amount: sumOrNull(r.cgst, r.sgst, r.igst),
      voucher_total: r.total,
      // The invoice's own e-way fields (if the sync sends them) – raw only, read by the e-way check.
      eway_src: ewaySourceFields(r),
    }),
  },
  {
    code: 'T05',
    table: 'tl_purchase',
    kind: 'VOUCHER',
    row: (r) => ({
      ...head(r, r.voucher_no),
      party_name: r.supplier_ledger,
      party_gstin: r.supplier_gstin,
      supplier_invoice_no: r.supplier_invoice_no,
      supplier_invoice_date: r.supplier_invoice_date,
      order_ref: r.order_no_ref,
      item_name: r.stock_item,
      qty: r.weight_kg ?? r.qty,
      uom: r.weight_kg != null ? 'KG' : r.unit,
      rate: r.rate,
      amount: r.amount,
      godown: r.godown,
    }),
  },
  {
    code: 'T06',
    table: 'tl_jobwork_charges',
    kind: 'VOUCHER',
    row: (r) => ({
      ...head(r, r.voucher_no),
      party_name: r.party_ledger,
      supplier_invoice_no: r.bill_no,
      challan_no: r.challan_ref,
      process: r.charge_ledger,
      item_name: r.charge_ledger,
      qty_kg: r.qty_kg,
      rate: r.rate_per_kg,
      amount: r.amount,
    }),
  },
  {
    code: 'T09',
    table: 'tl_receipts',
    kind: 'VOUCHER',
    row: (r) => ({ ...head(r, r.voucher_no), party_name: r.party_ledger, bill_ref: r.against_invoice_no, amount: r.amount, tds_amount: r.tds_deducted, mode: r.bill_type }),
  },
  {
    code: 'T14',
    table: 'tl_stock_journal',
    kind: 'VOUCHER',
    row: (r) => ({
      ...head(r, r.voucher_no),
      direction: r.role,
      item_name: r.consumed_item ?? r.produced_item ?? r.scrap_item,
      qty: r.weight_kg ?? r.consumed_qty ?? r.produced_qty ?? r.scrap_qty,
      uom: r.weight_kg != null ? 'KG' : r.unit,
      godown: r.godown,
    }),
  },
  { code: 'T10', table: 'tl_receivables', kind: 'SNAPSHOT', row: snapBill },
  { code: 'T11', table: 'tl_payables', kind: 'SNAPSHOT', row: snapBill },

  // ---- added 02-12 r2: the other 11 reports ----
  {
    code: 'T02',
    table: 'tl_po_lines',
    kind: 'VOUCHER',
    row: (r) => ({
      ...head(r, r.order_no, r.order_date),
      party_name: r.supplier_ledger,
      order_ref: r.order_no,
      item_name: r.stock_item,
      godown: r.godown,
      qty: r.ordered_qty,
      uom: r.unit,
      weight_kg: r.weight_kg,
      rate: r.rate,
      amount: r.amount,
      due_date: r.due_date,
    }),
  },
  {
    code: 'T02O',
    table: 'tl_po_outstanding',
    kind: 'SNAPSHOT',
    needsAsOn: true,
    row: (r) => ({
      order_no: r.order_no,
      order_date: r.order_date,
      party_name: r.supplier_ledger,
      item_name: r.stock_item,
      uom: r.unit,
      rate: r.rate,
      due_date: r.due_date,
      ordered_qty: r.ordered_qty,
      received_qty: r.received_qty,
      pending_qty: r.pending_qty,
    }),
  },
  {
    code: 'T03',
    table: 'tl_grn',
    kind: 'VOUCHER',
    row: (r) => ({ ...head(r, r.voucher_no), party_name: r.supplier_ledger, order_ref: r.order_no_ref, challan_no: r.challan_no, vehicle_no: r.vehicle_no, item_name: r.stock_item, godown: r.godown, qty: r.qty, uom: r.unit, weight_kg: r.weight_kg }),
  },
  {
    code: 'T04',
    table: 'tl_dr_cr_notes',
    kind: 'VOUCHER',
    row: (r) => ({
      ...head(r, r.voucher_no),
      narration: r.reason_narration ?? r.narration,
      note_type: r.note_type,
      party_name: r.party_ledger,
      party_side: r.party_side,
      against_ref: r.against_invoice_no,
      item_name: r.stock_item,
      qty: r.qty,
      uom: r.unit,
      rate: r.rate,
      amount: r.amount,
    }),
  },
  {
    code: 'T07',
    table: 'tl_delivery_note',
    kind: 'VOUCHER',
    row: (r) => ({ ...head(r, r.voucher_no), party_name: r.buyer_ledger, order_ref: r.buyer_order_no, vehicle_no: r.vehicle_no, item_name: r.stock_item, godown: r.godown, qty: r.qty, uom: r.unit, weight_kg: r.weight_kg }),
  },
  {
    code: 'T08',
    table: 'tl_so_lines',
    kind: 'VOUCHER',
    row: (r) => ({
      ...head(r, r.order_no, r.order_date),
      party_name: r.buyer_ledger,
      order_ref: r.order_no,
      item_name: r.stock_item,
      qty: r.ordered_qty,
      uom: r.unit,
      weight_kg: r.weight_kg,
      rate: r.rate,
      amount: r.amount,
      due_date: r.due_date,
    }),
  },
  {
    code: 'T08O',
    table: 'tl_so_outstanding',
    kind: 'SNAPSHOT',
    needsAsOn: true,
    row: (r) => ({
      order_no: r.order_no,
      order_date: r.order_date,
      party_name: r.buyer_ledger,
      item_name: r.stock_item,
      uom: r.unit,
      due_date: r.due_date,
      ordered_qty: r.ordered_qty,
      dispatched_qty: r.dispatched_qty,
      pending_qty: r.pending_qty,
    }),
  },
  {
    code: 'T12',
    table: 'tl_jobwork_movement',
    kind: 'VOUCHER',
    row: (r) => ({
      ...head(r, r.voucher_no),
      direction: r.direction,
      party_name: r.job_worker_ledger,
      process: r.process,
      challan_no: r.challan_no,
      order_ref: r.order_no_ref,
      item_name: r.stock_item,
      qty: r.qty_pcs,
      uom: r.unit,
      weight_kg: r.weight_kg,
      godown_from: r.godown_from,
      godown_to: r.godown_to,
    }),
  },
  {
    code: 'T13',
    table: 'tl_stock',
    kind: 'SNAPSHOT',
    row: (r) => ({
      as_on_date: r.as_on_date,
      godown: r.godown,
      stock_group: r.stock_group,
      item_name: r.stock_item,
      opening_qty: r.opening_qty,
      inward_qty: r.inward_qty,
      outward_qty: r.outward_qty,
      closing_qty: r.closing_qty,
      uom: r.unit,
      closing_weight_kg: r.closing_weight_kg,
    }),
  },
  {
    code: 'T15',
    table: 'tl_scrap_sales',
    kind: 'VOUCHER',
    row: (r) => ({ ...head(r, r.invoice_no), party_name: r.buyer_ledger, item_name: r.scrap_item, qty: r.qty, uom: r.unit, weight_kg: r.weight_kg, rate: r.rate, amount: r.amount }),
  },
  {
    code: 'T16',
    table: 'tl_ledger_master',
    kind: 'MASTER',
    // Only these fields: GSTIN / PAN yes, bank account / IFSC never (the tool does not fetch them either).
    row: (r) => ({
      ledger_name: r.ledger_name,
      guid: r.guid,
      alias: r.alias,
      group_name: r.group_name,
      primary_group: r.primary_group,
      gstin: r.gstin,
      pan: r.pan,
      state: r.state,
      address: r.address,
      contact_person: r.contact_person,
      phone: r.phone,
      email: r.email,
    }),
  },
  {
    code: 'T17',
    table: 'tl_stock_item_master',
    kind: 'MASTER',
    row: (r) => ({ item_name: r.stock_item, guid: r.guid, alias: r.alias, stock_group: r.stock_group, category: r.category, uom: r.unit, alt_uom: r.alternate_unit, conversion: r.conversion, hsn: r.hsn, gst_rate: r.gst_rate }),
  },
  {
    code: 'T18',
    table: 'tl_eway',
    kind: 'VOUCHER',
    row: (r) => ({
      ...head(r, r.invoice_no, r.invoice_date),
      party_name: r.buyer_ledger,
      // Any of Tally's names (EWAYBILLNO, eWayBillNumber, UDF / EWAYBILLDETAILS …) – fix 15, 06-12-2026.
      eway_bill_no: pickEwayNo(r),
      eway_bill_date: pickEwayDate(r),
      eway_src: ewaySourceFields(r),
      vehicle_no: r.vehicle_no,
      transporter: r.transporter,
      distance_km: r.distance_km,
      irn: r.irn,
      ack_no: r.ack_no,
      ack_date: r.ack_date,
    }),
  },
  {
    // T19 payments (Puja 06-12-2026). The bank / cash ledger name is read only to tell CASH from BANK – never stored.
    code: 'T19',
    table: 'tl_payments',
    kind: 'VOUCHER',
    row: (r) => ({
      ...head(r, r.voucher_no),
      // Party only for supplier payments (ledger group Sundry Creditors): expense / liability / loan ledgers can be
      // salaries, which are never loaded (22-12-2026: the sync column is paid_to_ledger; the name was blank on every row).
      party_name: isCreditorGroup(r.ledger_group) ? r.paid_to_ledger : null,
      bill_ref: r.against_bill_no ?? r.bill_ref,
      order_ref: r.cost_centre,
      amount: r.amount,
      tds_amount: r.tds_deducted,
      // bill_type (Agst Ref / Advance …) is the bill allocation, not the payment mode.
      mode: payMode(r.payment_mode ?? r.mode, r.bank_ledger ?? r.paid_from_ledger ?? r.cash_bank_ledger, r.voucher_type),
    }),
  },
];

/** CASH / BANK (+ the instrument word when given) from a payment voucher – the ledger name itself is never kept. */
export function payMode(mode: unknown, ledger: unknown, vtype: unknown): string | null {
  const raw = typeof mode === 'string' ? mode.trim() : '';
  // A bare "bank" / "cash" (sync DB) is the type itself and decides: a bank ledger named "… Cash Credit" stays BANK.
  if (/^(bank|cash)$/i.test(raw)) return raw.toUpperCase();
  const isCash = /\bcash\b/i.test(`${ledger ?? ''} ${vtype ?? ''} ${raw}`);
  const m = raw ? raw.replace(/\d{4,}/g, '').trim().slice(0, 40) : null;
  if (isCash) return m && /cash/i.test(m) ? m : 'CASH';
  if (ledger || m) return m ? (/^bank\b/i.test(m) ? m : `BANK ${m}`) : 'BANK';
  return null;
}

/** A payment to a supplier: the paid-to ledger sits under Sundry Creditors in Tally. */
export const isCreditorGroup = (group: unknown) => /^sundry creditors\b/i.test(String(group ?? '').trim());

/** A payment / cash line is cash when its mode or voucher type says so. */
export const isCashPayment = (mode: string | null | undefined, vtype: string | null | undefined) => /\bcash\b/i.test(`${mode ?? ''} ${vtype ?? ''}`);

/** Rows to load from one sync table: cancelled vouchers dropped, then mapped. */
export function mapSyncRows(m: SyncMap, src: SyncRow[]): SyncRow[] {
  return src.filter((r) => m.kind !== 'VOUCHER' || !Number(r.is_cancelled ?? 0)).map(m.row);
}

type SyncLog = { status?: unknown; finished_at?: unknown }[];
// "warning" runs finished too and wrote their data (since 18-12-2026 every run warns that old vouchers were left alone);
// counting only "ok" froze the PO / SO outstanding date at the last "ok" run (22-12-2026).
const finishedRuns = (log: SyncLog) =>
  log
    .filter((l) => ['ok', 'warning'].includes(String(l.status ?? '').toLowerCase()) && l.finished_at)
    .map((l) => String(l.finished_at))
    .sort();

/** As-on date for the outstanding views: the date of the last sync run that finished (tl_sync_log.finished_at). */
export function lastSyncDate(log: SyncLog): string | null {
  return finishedRuns(log).at(-1)?.slice(0, 10) ?? null;
}

/** When the sync tool last finished a run (tl_sync_log.finished_at is IST wall time) and how many hours ago; null = no run logged. */
export function syncAge(log: SyncLog, now: Date = new Date()): { at: string; hours: number } | null {
  const last = finishedRuns(log).at(-1);
  const t = last ? Date.parse(`${last.slice(0, 19).replace(' ', 'T')}+05:30`) : NaN;
  return Number.isNaN(t) ? null : { at: last!.slice(0, 16), hours: (now.getTime() - t) / 3_600_000 };
}

const clean = (s: string | undefined) => (s || '').replace(/^["']|["']$/g, '').trim().replace(/^postgresql\+psycopg2:/, 'postgresql:');
/**
 * TALLY_SYNC_DB_URL, else (11-12-2026: the key was never set on the server, so the daily job skipped since 05-12)
 * the app's own DATABASE_URL with the database TALLY_SYNC_DB_NAME (default ceebuild_tally_data) – the sync DB sits on
 * the same PostgreSQL server and the app login can read it. Read-only either way.
 */
export function tallySyncUrl(env: Record<string, string | undefined> = process.env): string {
  const own = clean(env.TALLY_SYNC_DB_URL);
  if (own) return own;
  const app = clean(env.DATABASE_URL);
  if (!app) return '';
  try {
    const u = new URL(app);
    u.pathname = `/${clean(env.TALLY_SYNC_DB_NAME) || 'ceebuild_tally_data'}`;
    u.search = '';
    return u.toString();
  } catch {
    return '';
  }
}
