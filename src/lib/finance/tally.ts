// Tally report import rules (Puja Agarwal, 01-12-2026: "Ceebuild_Tally_Reports_Required" T01–T18).
// Pure module: maps one exported row (CSV / Excel / XML / n8n JSON) to the tl_* table columns.
//
// Rules: data as-is and read-only, voucher GUID kept, only from 01-04-2025, never deleted (append by
// GUID; a re-sent voucher with a higher ALTERID updates its row). Never imported: profit & loss,
// balance sheet, costing, quotations, payroll, bank account numbers (any bank / IFSC / account-number
// field is dropped from the stored raw row).
//
// App codes: T01 sales, T05 purchase, T06 job work differ from Puja's JSON numbering (her T06 / T01 / T05),
// the other 15 reports use her numbers (T02O / T08O = the outstanding views of T02 / T08); see `spec`.
// The JSON with the exact Tally paths was not available, so the column names below are the usual
// Tally export headers plus common spellings; unknown headers stay in `raw`.

import { pickEwayDate, pickEwayNo } from './ewayField';

export const TALLY_FROM_DATE = '2025-04-01';

export type ColType = 'text' | 'num' | 'date' | 'int';
export interface ColDef {
  col: string;
  type: ColType;
  aliases: string[];
  required?: boolean;
}
export interface ReportDef {
  code: string;
  table: string;
  label: string;
  /**
   * VOUCHER = keyed by GUID + line (from 01-04-2025, updated only on a higher ALTERID);
   * SNAPSHOT = figures on an as-on date (keys below, a later load of the same date replaces them);
   * MASTER = one row per name (ledger / stock item), updated when Tally's values change.
   */
  kind: 'VOUCHER' | 'SNAPSHOT' | 'MASTER';
  cols: ColDef[];
  /** Unique key (defaults: VOUCHER guid + line_no; SNAPSHOT as_on_date + party_name + bill_ref). */
  keys?: string[];
  /** SNAPSHOT / MASTER: a row is rewritten only when one of these differs (default: every non-key column). */
  changeCols?: string[];
  /** VOUCHER: a row is also rewritten (same ALTERID) when one of these was empty and the new load has a value. */
  fillCols?: string[];
  /** Puja's report no. in Ceebuild_Tally_Reports_Required_01-12-2026.json (the app's own codes T01 / T05 / T06 differ). */
  spec: string;
  /** Table of the Tally sync tool (ceebuild_tally.db) this report is loaded from. */
  syncTable: string;
}

export const DEFAULT_KEYS: Record<ReportDef['kind'], string[]> = { VOUCHER: ['guid', 'line_no'], SNAPSHOT: ['as_on_date', 'party_name', 'bill_ref'], MASTER: [] };
export const reportKeys = (def: ReportDef) => def.keys ?? DEFAULT_KEYS[def.kind];
/** Date column used for "from – to" (none for masters). */
export const reportDateCol = (def: ReportDef) => (def.kind === 'VOUCHER' ? 'voucher_date' : def.kind === 'SNAPSHOT' ? 'as_on_date' : null);

const c = (col: string, type: ColType, aliases: string[], required = false): ColDef => ({ col, type, aliases: [col, ...aliases], required });

const VOUCHER_HEAD: ColDef[] = [
  c('guid', 'text', ['voucher guid', 'vchguid', 'remote id', 'remoteid', 'masterid guid'], true),
  c('line_no', 'int', ['line', 'line no', 'sl no', 'entry no']),
  c('alter_id', 'int', ['alterid', 'alter id']),
  c('voucher_no', 'text', ['voucher no', 'vch no', 'voucher number', 'vchno', 'invoice no', 'bill no']),
  c('voucher_date', 'date', ['date', 'voucher date', 'vch date', 'vchdate'], true),
  c('voucher_type', 'text', ['voucher type', 'vch type', 'vchtype', 'type']),
  c('narration', 'text', ['narration', 'remarks']),
];

export const TALLY_REPORTS: Record<string, ReportDef> = {
  T01: {
    code: 'T01',
    spec: 'T06',
    syncTable: 'tl_sales',
    table: 'tl_sales',
    label: 'Sales vouchers',
    kind: 'VOUCHER',
    cols: [
      ...VOUCHER_HEAD,
      c('party_name', 'text', ['party', 'party name', 'party ledger', 'party ledger name', 'partyledgername', 'buyer', 'particulars']),
      c('party_gstin', 'text', ['gstin', 'party gstin', 'gstin/uin', 'buyer gstin']),
      c('order_ref', 'text', ['order no', 'order ref', 'buyer order no', "buyer's order no", 'po no', 'po number', 'basic order ref', 'cost centre']),
      c('dispatch_ref', 'text', ['dispatch doc no', 'dispatch ref', 'delivery note no', 'lr no']),
      c('item_name', 'text', ['item', 'stock item', 'stock item name', 'item name']),
      c('qty', 'num', ['quantity', 'billed qty', 'actual qty']),
      c('uom', 'text', ['unit', 'units']),
      c('rate', 'num', ['item rate']),
      c('taxable_value', 'num', ['taxable', 'taxable value', 'assessable value', 'amount', 'value']),
      c('tax_amount', 'num', ['tax', 'gst', 'tax amount', 'total tax']),
      c('voucher_total', 'num', ['total', 'invoice value', 'gross total', 'voucher amount']),
    ],
  },
  T05: {
    code: 'T05',
    spec: 'T01',
    syncTable: 'tl_purchase',
    table: 'tl_purchase',
    label: 'Purchase vouchers',
    kind: 'VOUCHER',
    cols: [
      ...VOUCHER_HEAD,
      c('party_name', 'text', ['party', 'party name', 'party ledger', 'party ledger name', 'supplier', 'particulars']),
      c('party_gstin', 'text', ['gstin', 'party gstin', 'gstin/uin', 'supplier gstin']),
      c('supplier_invoice_no', 'text', ['supplier invoice no', 'reference no', 'ref no', 'supplier inv no', 'bill ref']),
      c('supplier_invoice_date', 'date', ['supplier invoice date', 'reference date', 'ref date']),
      c('order_ref', 'text', ['order no', 'order ref', 'po no', 'po number', 'purchase order', 'indent no', 'cost centre']),
      c('ledger_name', 'text', ['ledger', 'ledger name', 'purchase ledger', 'expense ledger']),
      c('item_name', 'text', ['item', 'stock item', 'stock item name', 'item name']),
      c('qty', 'num', ['quantity', 'billed qty', 'actual qty']),
      c('uom', 'text', ['unit', 'units']),
      c('rate', 'num', ['item rate']),
      c('amount', 'num', ['value', 'taxable', 'taxable value', 'net amount']),
      c('godown', 'text', ['godown', 'location']),
    ],
  },
  T06: {
    code: 'T06',
    spec: 'T05',
    syncTable: 'tl_jobwork_charges',
    table: 'tl_jobwork',
    label: 'Job-work / galvanising charges',
    kind: 'VOUCHER',
    cols: [
      ...VOUCHER_HEAD,
      c('party_name', 'text', ['party', 'party name', 'party ledger', 'job worker', 'galvaniser', 'particulars']),
      c('party_gstin', 'text', ['gstin', 'party gstin', 'gstin/uin']),
      c('supplier_invoice_no', 'text', ['supplier invoice no', 'reference no', 'ref no', 'bill ref']),
      c('challan_no', 'text', ['challan', 'challan no', 'job work challan', 'out challan no', 'in challan no', 'tracking no']),
      c('order_ref', 'text', ['order no', 'order ref', 'po no', 'po number', 'cost centre', 'lot no']),
      c('process', 'text', ['process', 'job type', 'nature of job']),
      c('item_name', 'text', ['item', 'stock item', 'item name']),
      c('qty_kg', 'num', ['qty', 'quantity', 'weight', 'weight kg', 'qty kg']),
      c('rate', 'num', ['item rate']),
      c('amount', 'num', ['value', 'taxable', 'taxable value', 'net amount']),
    ],
  },
  T09: {
    code: 'T09',
    spec: 'T09',
    syncTable: 'tl_receipts',
    table: 'tl_receipts',
    label: 'Receipts',
    kind: 'VOUCHER',
    // 11-12-2026: 19 receipts (loans, suspense, misc. income, RAMDIHA on-account) came from the old SQLite file without
    // an amount and kept it empty (same ALTERID) – Rs 7.93 cr short of Tally. Fill them from the sync DB.
    fillCols: ['amount', 'tds_amount', 'bill_ref'],
    cols: [
      ...VOUCHER_HEAD,
      c('party_name', 'text', ['party', 'party name', 'party ledger', 'particulars', 'received from']),
      c('bill_ref', 'text', ['bill ref', 'against ref', 'bill no', 'invoice no', 'agst ref', 'reference']),
      c('order_ref', 'text', ['order no', 'order ref', 'po no', 'cost centre']),
      c('amount', 'num', ['amount', 'credit', 'received']),
      c('tds_amount', 'num', ['tds', 'tds amount']),
      c('retention_amount', 'num', ['retention', 'retention amount', 'security deposit']),
      c('mode', 'text', ['mode', 'payment mode', 'instrument type', 'transaction type']),
    ],
  },
  T10: {
    code: 'T10',
    spec: 'T10',
    syncTable: 'tl_receivables',
    changeCols: ['pending_amount', 'due_date'],
    table: 'tl_receivables',
    label: 'Receivables (bills outstanding)',
    kind: 'SNAPSHOT',
    cols: [
      c('as_on_date', 'date', ['as on', 'as on date', 'report date']),
      c('party_name', 'text', ['party', 'party name', 'ledger', 'ledger name', 'particulars'], true),
      c('bill_ref', 'text', ['ref no', 'bill no', 'bill ref', 'invoice no', 'ref. no.', 'name'], true),
      c('bill_date', 'date', ['date', 'bill date', 'invoice date']),
      c('due_date', 'date', ['due on', 'due date', 'due']),
      c('order_ref', 'text', ['order no', 'order ref', 'po no', 'cost centre']),
      c('bill_amount', 'num', ['opening amount', 'bill amount', 'original amount', 'invoice amount']),
      c('pending_amount', 'num', ['pending amount', 'pending', 'balance', 'closing balance', 'outstanding', 'amount'], true),
      c('retention_amount', 'num', ['retention', 'retention amount']),
      c('credit_days', 'int', ['credit days', 'credit period']),
    ],
  },
  T11: {
    code: 'T11',
    spec: 'T11',
    syncTable: 'tl_payables',
    changeCols: ['pending_amount', 'due_date'],
    table: 'tl_payables',
    label: 'Payables (bills outstanding)',
    kind: 'SNAPSHOT',
    cols: [
      c('as_on_date', 'date', ['as on', 'as on date', 'report date']),
      c('party_name', 'text', ['party', 'party name', 'ledger', 'ledger name', 'particulars'], true),
      c('bill_ref', 'text', ['ref no', 'bill no', 'bill ref', 'invoice no', 'ref. no.', 'name'], true),
      c('bill_date', 'date', ['date', 'bill date', 'invoice date']),
      c('due_date', 'date', ['due on', 'due date', 'due']),
      c('ledger_group', 'text', ['group', 'under', 'ledger group', 'parent']),
      c('order_ref', 'text', ['order no', 'order ref', 'po no', 'cost centre']),
      c('bill_amount', 'num', ['opening amount', 'bill amount', 'original amount']),
      c('pending_amount', 'num', ['pending amount', 'pending', 'balance', 'closing balance', 'outstanding', 'amount'], true),
      c('credit_days', 'int', ['credit days', 'credit period']),
    ],
  },
  T14: {
    code: 'T14',
    spec: 'T14',
    syncTable: 'tl_stock_journal',
    table: 'tl_stock_journal',
    label: 'Stock journal (issues / consumption)',
    kind: 'VOUCHER',
    cols: [
      ...VOUCHER_HEAD,
      c('direction', 'text', ['direction', 'source/destination', 'in/out', 'consumption/production']),
      c('item_name', 'text', ['item', 'stock item', 'item name']),
      c('godown', 'text', ['godown', 'location']),
      c('order_ref', 'text', ['order no', 'order ref', 'po no', 'cost centre', 'batch']),
      c('qty', 'num', ['quantity', 'actual qty']),
      c('uom', 'text', ['unit', 'units']),
      c('rate', 'num', ['item rate']),
      c('amount', 'num', ['value']),
    ],
  },

  // ---- Added 02-12-2026 r2: the other 11 reports of Puja's list (codes = her numbers). ----
  T02: {
    code: 'T02',
    spec: 'T02',
    syncTable: 'tl_po_lines',
    table: 'tl_po_lines',
    label: 'Purchase order lines',
    kind: 'VOUCHER',
    cols: [
      ...VOUCHER_HEAD,
      c('party_name', 'text', ['party', 'party name', 'supplier', 'supplier ledger']),
      c('order_ref', 'text', ['order no', 'po no', 'purchase order no']),
      c('item_name', 'text', ['item', 'stock item', 'item name']),
      c('godown', 'text', ['location']),
      c('qty', 'num', ['ordered qty', 'quantity']),
      c('uom', 'text', ['unit', 'units']),
      c('weight_kg', 'num', ['weight', 'weight kg']),
      c('rate', 'num', ['item rate']),
      c('amount', 'num', ['value']),
      c('due_date', 'date', ['due on', 'due date']),
    ],
  },
  T02O: {
    code: 'T02O',
    spec: 'T02',
    syncTable: 'tl_po_outstanding',
    table: 'tl_po_outstanding',
    label: 'Purchase order outstanding',
    kind: 'SNAPSHOT',
    keys: ['as_on_date', 'order_no', 'party_name', 'item_name'],
    cols: [
      c('as_on_date', 'date', ['as on', 'as on date', 'report date']),
      c('order_no', 'text', ['order no', 'po no'], true),
      c('order_date', 'date', ['order date', 'date']),
      c('party_name', 'text', ['party', 'supplier', 'supplier ledger'], true),
      c('item_name', 'text', ['item', 'stock item']),
      c('uom', 'text', ['unit']),
      c('rate', 'num', []),
      c('due_date', 'date', ['due on', 'due date']),
      c('ordered_qty', 'num', ['ordered']),
      c('received_qty', 'num', ['received']),
      c('pending_qty', 'num', ['pending', 'balance']),
    ],
  },
  T03: {
    code: 'T03',
    spec: 'T03',
    syncTable: 'tl_grn',
    table: 'tl_grn',
    label: 'Receipt notes (GRN)',
    kind: 'VOUCHER',
    cols: [
      ...VOUCHER_HEAD,
      c('party_name', 'text', ['party', 'supplier', 'supplier ledger']),
      c('order_ref', 'text', ['order no', 'po no', 'order no ref']),
      c('challan_no', 'text', ['challan', 'challan no']),
      c('vehicle_no', 'text', ['vehicle', 'vehicle no']),
      c('item_name', 'text', ['item', 'stock item']),
      c('godown', 'text', ['location']),
      c('qty', 'num', ['quantity']),
      c('uom', 'text', ['unit']),
      c('weight_kg', 'num', ['weight', 'weight kg']),
    ],
  },
  T04: {
    code: 'T04',
    spec: 'T04',
    syncTable: 'tl_dr_cr_notes',
    table: 'tl_dr_cr_notes',
    label: 'Debit / credit notes',
    kind: 'VOUCHER',
    cols: [
      ...VOUCHER_HEAD,
      c('note_type', 'text', ['note type']),
      c('party_name', 'text', ['party', 'party ledger']),
      c('party_side', 'text', ['side']),
      c('against_ref', 'text', ['against invoice no', 'against ref', 'agst ref']),
      c('item_name', 'text', ['item', 'stock item']),
      c('qty', 'num', ['quantity']),
      c('uom', 'text', ['unit']),
      c('rate', 'num', ['item rate']),
      c('amount', 'num', ['value']),
    ],
  },
  T07: {
    code: 'T07',
    spec: 'T07',
    syncTable: 'tl_delivery_note',
    table: 'tl_delivery_note',
    label: 'Delivery notes',
    kind: 'VOUCHER',
    cols: [
      ...VOUCHER_HEAD,
      c('party_name', 'text', ['party', 'buyer', 'buyer ledger']),
      c('order_ref', 'text', ['order no', 'buyer order no', 'po no']),
      c('vehicle_no', 'text', ['vehicle', 'vehicle no']),
      c('item_name', 'text', ['item', 'stock item']),
      c('godown', 'text', ['location']),
      c('qty', 'num', ['quantity']),
      c('uom', 'text', ['unit']),
      c('weight_kg', 'num', ['weight', 'weight kg']),
    ],
  },
  T08: {
    code: 'T08',
    spec: 'T08',
    syncTable: 'tl_so_lines',
    table: 'tl_so_lines',
    label: 'Sales order lines',
    kind: 'VOUCHER',
    cols: [
      ...VOUCHER_HEAD,
      c('party_name', 'text', ['party', 'buyer', 'buyer ledger']),
      c('order_ref', 'text', ['order no', 'buyer order no', 'po no']),
      c('item_name', 'text', ['item', 'stock item']),
      c('qty', 'num', ['ordered qty', 'quantity']),
      c('uom', 'text', ['unit']),
      c('weight_kg', 'num', ['weight', 'weight kg']),
      c('rate', 'num', ['item rate']),
      c('amount', 'num', ['value']),
      c('due_date', 'date', ['due on', 'due date']),
    ],
  },
  T08O: {
    code: 'T08O',
    spec: 'T08',
    syncTable: 'tl_so_outstanding',
    table: 'tl_so_outstanding',
    label: 'Sales order outstanding',
    kind: 'SNAPSHOT',
    keys: ['as_on_date', 'order_no', 'party_name', 'item_name'],
    cols: [
      c('as_on_date', 'date', ['as on', 'as on date', 'report date']),
      c('order_no', 'text', ['order no', 'buyer order no'], true),
      c('order_date', 'date', ['order date', 'date']),
      c('party_name', 'text', ['party', 'buyer', 'buyer ledger'], true),
      c('item_name', 'text', ['item', 'stock item']),
      c('uom', 'text', ['unit']),
      c('due_date', 'date', ['due on', 'due date']),
      c('ordered_qty', 'num', ['ordered']),
      c('dispatched_qty', 'num', ['dispatched']),
      c('pending_qty', 'num', ['pending', 'balance']),
    ],
  },
  T12: {
    code: 'T12',
    spec: 'T12',
    syncTable: 'tl_jobwork_movement',
    table: 'tl_jobwork_movement',
    label: 'Job-work material movement',
    kind: 'VOUCHER',
    cols: [
      ...VOUCHER_HEAD,
      c('direction', 'text', ['in/out']),
      c('party_name', 'text', ['party', 'job worker', 'job worker ledger']),
      c('process', 'text', []),
      c('challan_no', 'text', ['challan', 'challan no']),
      c('order_ref', 'text', ['order no', 'order no ref', 'po no']),
      c('item_name', 'text', ['item', 'stock item']),
      c('qty', 'num', ['quantity', 'qty pcs']),
      c('uom', 'text', ['unit']),
      c('weight_kg', 'num', ['weight', 'weight kg']),
      c('godown_from', 'text', ['from godown']),
      c('godown_to', 'text', ['to godown']),
    ],
  },
  T13: {
    code: 'T13',
    spec: 'T13',
    syncTable: 'tl_stock',
    table: 'tl_stock',
    label: 'Stock summary (book stock, qty only)',
    kind: 'SNAPSHOT',
    keys: ['as_on_date', 'godown', 'item_name'],
    cols: [
      c('as_on_date', 'date', ['as on', 'as on date', 'report date']),
      c('godown', 'text', ['location']),
      c('stock_group', 'text', ['group', 'stock group']),
      c('item_name', 'text', ['item', 'stock item'], true),
      c('opening_qty', 'num', ['opening']),
      c('inward_qty', 'num', ['inward', 'inwards']),
      c('outward_qty', 'num', ['outward', 'outwards']),
      c('closing_qty', 'num', ['closing', 'closing balance']),
      c('uom', 'text', ['unit']),
      c('closing_weight_kg', 'num', ['closing kg', 'closing weight']),
    ],
  },
  T15: {
    code: 'T15',
    spec: 'T15',
    syncTable: 'tl_scrap_sales',
    table: 'tl_scrap_sales',
    label: 'Scrap sales',
    kind: 'VOUCHER',
    cols: [
      ...VOUCHER_HEAD,
      c('party_name', 'text', ['party', 'buyer', 'buyer ledger']),
      c('item_name', 'text', ['item', 'scrap item', 'stock item']),
      c('qty', 'num', ['quantity']),
      c('uom', 'text', ['unit']),
      c('weight_kg', 'num', ['weight', 'weight kg']),
      c('rate', 'num', ['item rate']),
      c('amount', 'num', ['value']),
    ],
  },
  T16: {
    code: 'T16',
    spec: 'T16',
    syncTable: 'tl_ledger_master',
    table: 'tl_ledger_master',
    label: 'Ledger master (parties, no bank details)',
    kind: 'MASTER',
    keys: ['ledger_name'],
    cols: [
      c('ledger_name', 'text', ['ledger', 'name', 'party name'], true),
      c('guid', 'text', []),
      c('alias', 'text', []),
      c('group_name', 'text', ['group', 'under', 'parent']),
      c('primary_group', 'text', ['primary group']),
      c('gstin', 'text', ['gstin/uin', 'gst no']),
      c('pan', 'text', ['pan no', 'it pan']),
      c('state', 'text', []),
      c('address', 'text', []),
      c('contact_person', 'text', ['contact']),
      c('phone', 'text', ['mobile']),
      c('email', 'text', ['e-mail']),
    ],
  },
  T17: {
    code: 'T17',
    spec: 'T17',
    syncTable: 'tl_stock_item_master',
    table: 'tl_stock_item_master',
    label: 'Stock item master',
    kind: 'MASTER',
    keys: ['item_name'],
    cols: [
      c('item_name', 'text', ['stock item', 'item', 'name'], true),
      c('guid', 'text', []),
      c('alias', 'text', []),
      c('stock_group', 'text', ['group', 'under', 'parent']),
      c('category', 'text', []),
      c('uom', 'text', ['unit', 'base unit']),
      c('alt_uom', 'text', ['alternate unit', 'alt unit']),
      c('conversion', 'num', []),
      c('hsn', 'text', ['hsn code', 'hsn/sac']),
      c('gst_rate', 'num', ['gst %', 'gst rate %']),
    ],
  },
  T18: {
    code: 'T18',
    spec: 'T18',
    syncTable: 'tl_eway',
    table: 'tl_eway',
    label: 'E-way bills / e-invoices',
    kind: 'VOUCHER',
    fillCols: ['eway_bill_no', 'eway_bill_date'],
    cols: [
      ...VOUCHER_HEAD,
      c('party_name', 'text', ['party', 'buyer', 'buyer ledger']),
      // Fix 15 (06-12-2026): every name Tally / n8n uses; nested UDF / EWAYBILLDETAILS blocks via pickEwayNo below.
      c('eway_bill_no', 'text', ['e-way bill no', 'eway bill no', 'e-way bill number', 'ewaybillnumber', 'eway bill num', 'ewb no', 'ewb number', 'e-way no', 'eway no']),
      c('eway_bill_date', 'date', ['e-way bill date', 'ewb date']),
      c('vehicle_no', 'text', ['vehicle', 'vehicle no']),
      c('transporter', 'text', []),
      c('distance_km', 'num', ['distance']),
      c('irn', 'text', []),
      c('ack_no', 'text', ['ack no']),
      c('ack_date', 'date', ['ack date']),
    ],
  },
  // Puja 06-12-2026 ("load the Tally bank payment vouchers"): payment vouchers (bank + cash) for the bank statement,
  // cash and party-ledger checks. Only party, bill ref, amount, TDS and mode – never the bank ledger / account no.
  T19: {
    code: 'T19',
    spec: 'T19',
    syncTable: 'tl_payments',
    table: 'tl_payments',
    label: 'Payments (bank / cash)',
    kind: 'VOUCHER',
    // Rows loaded before 22-12-2026 have no party and some no mode (wrong sync columns were read): filled on the next load.
    fillCols: ['party_name', 'mode'],
    cols: [
      ...VOUCHER_HEAD,
      c('party_name', 'text', ['party', 'party name', 'party ledger', 'particulars', 'paid to']),
      c('bill_ref', 'text', ['bill ref', 'against ref', 'bill no', 'invoice no', 'agst ref', 'reference']),
      c('order_ref', 'text', ['order no', 'order ref', 'po no', 'cost centre']),
      c('amount', 'num', ['amount', 'debit', 'paid']),
      c('tds_amount', 'num', ['tds', 'tds amount', 'tds deducted']),
      c('mode', 'text', ['mode', 'payment mode', 'instrument type', 'transaction type']),
    ],
  },
};

export const TALLY_CODES = Object.keys(TALLY_REPORTS);

/**
 * Receipt lines that are receipts in Tally (11-12-2026). The old SQLite load (02-12) also stored the contra lines of
 * each receipt (bank / Factory Cash / TDS ledger, no amount); Tally's receipt export no longer has them, so they are
 * left out of every receipt list (never deleted). A line whose amount Tally gives is always kept.
 */
export const REAL_RECEIPT_LINE = { amount: { not: null } } as const;
export const tableToCode = (table: string) => Object.values(TALLY_REPORTS).find((r) => r.table === table)?.code ?? null;

/** Reports that must never be imported (Puja's rule) – recognised by name so a wrong file is refused. */
const FORBIDDEN_REPORT = /(profit|p\s*&\s*l|\bpnl\b|balance\s*sheet|costing|cost\s*cent(re|er)\s*summary|quotation|payroll|salary|attendance|pay\s*slip|bank\s*book|bank\s*statement)/i;
export function forbiddenReport(name: string | null | undefined): boolean {
  return FORBIDDEN_REPORT.test(String(name ?? ''));
}
/** Voucher types never imported. */
const FORBIDDEN_VTYPE = /(payroll|attendance|quotation|memorandum|salary)/i;
/** Raw fields never stored (bank account numbers). */
const BANK_FIELD = /(bank|ifsc|a\/c|acct|account\s*(no|number|num)|accountno|accountnumber|micr)/i;

export const normKey = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Drop bank / account-number fields from a raw row. */
export function scrubRaw(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (BANK_FIELD.test(k)) continue;
    if (v === undefined || v === null || v === '') continue;
    out[k] = typeof v === 'object' && !(v instanceof Date) ? JSON.parse(JSON.stringify(v)) : v instanceof Date ? v.toISOString() : v;
  }
  return out;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, '0');
const validYmd = (y: number, m: number, d: number) => {
  if (!(y > 1990 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const s = `${y}-${pad(m)}-${pad(d)}`;
  return new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s ? s : null;
};

/** Date from Tally / Excel forms: 2025-04-01, 01-04-2025, 1/4/25, 20250401 (Tally XML), 1-Apr-2025, Excel serial. */
export function parseDate(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === 'number') {
    if (v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + v * 86_400_000).toISOString().slice(0, 10);
    if (v > 19900000 && v < 21000000) return parseDate(String(v));
    return null;
  }
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return validYmd(+m[1], +m[2], +m[3]);
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return validYmd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s);
  if (m) return validYmd(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s,]+(\d{2,4})$/.exec(s);
  if (m && MONTHS[m[2].toLowerCase()]) return validYmd(m[3].length === 2 ? 2000 + +m[3] : +m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  return null;
}

/** Amount from Tally forms: "1,23,456.00", "(500)", "500 Dr", "-500", "₹ 500". Cr / brackets = negative. */
export function parseNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (/\bcr\.?$/i.test(s)) neg = !neg;
  s = s.replace(/\b(dr|cr)\.?$/i, '').replace(/[₹,\s]|rs\.?/gi, '');
  const unit = /^(-?\d+(\.\d+)?)[a-z]*$/i.exec(s);
  if (!unit) return null;
  const n = Number(unit[1]);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

export type MappedRow = Record<string, string | number | null> & { raw: Record<string, unknown> };
export type MapResult = { ok: true; row: MappedRow } | { ok: false; skip?: boolean; error: string };

/** Map one exported row to the report's columns. `asOnDate` is the snapshot date for T10 / T11. */
export function mapTallyRow(code: string, input: Record<string, unknown>, opts: { asOnDate?: string | null } = {}): MapResult {
  const def = TALLY_REPORTS[code];
  if (!def) return { ok: false, error: `Report ${code} is not imported (only ${TALLY_CODES.join(', ')}).` };
  const byKey = new Map<string, unknown>();
  for (const [k, v] of Object.entries(input ?? {})) if (!BANK_FIELD.test(k)) byKey.set(normKey(k), v);
  const row: Record<string, string | number | null> = {};
  for (const col of def.cols) {
    let v: unknown;
    for (const a of col.aliases) {
      const x = byKey.get(normKey(a));
      if (x !== undefined && x !== null && x !== '') {
        v = x;
        break;
      }
    }
    let out: string | number | null = null;
    if (v !== undefined) {
      if (col.type === 'date') {
        out = parseDate(v);
        if (out === null) return { ok: false, error: `${col.col}: "${String(v)}" is not a date.` };
      } else if (col.type === 'num') {
        out = parseNum(v);
        if (out === null) return { ok: false, error: `${col.col}: "${String(v)}" is not a number.` };
      } else if (col.type === 'int') {
        const n = parseNum(v);
        out = n === null ? null : Math.trunc(n);
      } else out = String(v).replace(/\s+/g, ' ').trim().slice(0, 500) || null;
    }
    row[col.col] = out;
  }
  // E-way bill no. nested in a UDF / EWAYBILLDETAILS block or under another name (fix 15).
  if ('eway_bill_no' in row && !row.eway_bill_no) row.eway_bill_no = pickEwayNo(input);
  if ('eway_bill_date' in row && !row.eway_bill_date) row.eway_bill_date = parseDate(pickEwayDate(input));
  if (def.kind === 'SNAPSHOT' && !row.as_on_date) row.as_on_date = opts.asOnDate ?? null;
  for (const col of def.cols) if (col.required && (row[col.col] === null || row[col.col] === undefined)) return { ok: false, error: `${col.col} is missing.` };
  // Snapshot / master keys are NOT NULL: an empty text key part (e.g. no godown) is stored as '' so a reload matches it.
  if (def.kind !== 'VOUCHER') for (const k of reportKeys(def)) if (k !== 'as_on_date' && row[k] === null) row[k] = '';
  if (def.kind === 'SNAPSHOT' && !row.as_on_date) return { ok: false, error: 'as_on_date is missing (give the report date).' };
  if (def.kind === 'VOUCHER') {
    if (String(row.voucher_date) < TALLY_FROM_DATE) return { ok: false, skip: true, error: `before ${TALLY_FROM_DATE}` };
    if (FORBIDDEN_VTYPE.test(String(row.voucher_type ?? ''))) return { ok: false, error: `voucher type "${row.voucher_type}" is not imported.` };
    if (row.line_no === null) row.line_no = 0;
  }
  return { ok: true, row: { ...row, raw: scrubRaw(input ?? {}) } as MappedRow };
}

/**
 * Map a batch: voucher rows sharing a GUID without their own line numbers get 0, 1, 2 … in file order
 * (one export row per voucher line). Returns the mapped rows and per-row errors (1-based row no).
 */
export function mapTallyRows(code: string, rows: Record<string, unknown>[], opts: { asOnDate?: string | null } = {}) {
  const ok: MappedRow[] = [];
  const errors: { row: number; error: string }[] = [];
  let skipped = 0;
  const nextLine = new Map<string, number>();
  const def = TALLY_REPORTS[code];
  rows.forEach((r, i) => {
    const res = mapTallyRow(code, r, opts);
    if (!res.ok) {
      if (res.skip) skipped++;
      else errors.push({ row: i + 1, error: res.error });
      return;
    }
    if (def?.kind === 'VOUCHER') {
      const hasLine = Object.keys(r).some((k) => def.cols.find((c0) => c0.col === 'line_no')!.aliases.some((a) => normKey(a) === normKey(k)));
      if (!hasLine) {
        const g = String(res.row.guid);
        const n = nextLine.get(g) ?? 0;
        res.row.line_no = n;
        nextLine.set(g, n + 1);
      }
    }
    ok.push(res.row);
  });
  return { rows: ok, errors, skipped };
}

/**
 * Rows of a Tally XML export (ENVELOPE / TALLYMESSAGE / VOUCHER with ALLINVENTORYENTRIES.LIST or
 * LEDGERENTRIES.LIST). One row per inventory line (else per ledger line, else one per voucher); the
 * voucher's own fields (GUID, ALTERID, DATE, VOUCHERNUMBER, VOUCHERTYPENAME, PARTYLEDGERNAME …) are
 * copied to each line. Generic: any simple child tag becomes a field.
 */
export function parseTallyXml(xml: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)).trim();
  const simple = (body: string) => {
    const f: Record<string, unknown> = {};
    // Only direct simple tags: <TAG>text</TAG> without nested tags.
    for (const m of body.matchAll(/<([A-Z0-9.]+)(?:\s[^>]*)?>([^<]*)<\/\1>/g)) if (!(m[1] in f)) f[m[1]] = decode(m[2]);
    return f;
  };
  const strip = (body: string, tag: string) => body.replace(new RegExp(`<${tag}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${tag}>`, 'g'), '');
  const LIST_TAGS = ['ALLINVENTORYENTRIES.LIST', 'INVENTORYENTRIES.LIST', 'INVENTORYENTRIESIN.LIST', 'INVENTORYENTRIESOUT.LIST', 'ALLLEDGERENTRIES.LIST', 'LEDGERENTRIES.LIST', 'BILLALLOCATIONS.LIST'];
  for (const vm of xml.matchAll(/<VOUCHER(\s[^>]*)?>([\s\S]*?)<\/VOUCHER>/g)) {
    const body = vm[2];
    let head = body;
    for (const t of LIST_TAGS) head = strip(head, t);
    // E-way bill block (EWAYBILLDETAILS.LIST: BILLNUMBER / BILLDATE): read apart so its DATE never replaces the voucher date.
    const ewb = /<EWAYBILLDETAILS\.LIST(?:\s[^>]*)?>([\s\S]*?)<\/EWAYBILLDETAILS\.LIST>/.exec(head);
    head = strip(head, 'EWAYBILLDETAILS\\.LIST');
    const vf = simple(head);
    if (ewb) {
      const e = simple(ewb[1]);
      if (!vf.EWAYBILLNO && e.BILLNUMBER) vf.EWAYBILLNO = e.BILLNUMBER;
      if (!vf.EWAYBILLDATE && (e.BILLDATE ?? e.DATE)) vf.EWAYBILLDATE = e.BILLDATE ?? e.DATE;
    }
    const attrs = vm[1] ?? '';
    const vt = /VCHTYPE="([^"]*)"/.exec(attrs);
    if (vt && !vf.VOUCHERTYPENAME) vf.VOUCHERTYPENAME = decode(vt[1]);
    const lineTag = ['ALLINVENTORYENTRIES.LIST', 'INVENTORYENTRIES.LIST', 'INVENTORYENTRIESIN.LIST', 'INVENTORYENTRIESOUT.LIST'].find((t) => body.includes(`<${t}`)) ?? null;
    const lines = lineTag ? [...body.matchAll(new RegExp(`<${lineTag.replace(/\./g, '\\.')}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${lineTag.replace(/\./g, '\\.')}>`, 'g'))].map((m) => ({ ...simple(m[1]), DIRECTION: lineTag.endsWith('OUT.LIST') ? 'OUT' : lineTag.endsWith('IN.LIST') ? 'IN' : undefined })) : [];
    const rows = lines.length ? lines : [{}];
    rows.forEach((l, i) => out.push({ ...vf, ...Object.fromEntries(Object.entries(l).filter(([, v]) => v !== undefined)), LINE_NO: i, VOUCHER_DATE: vf.DATE, VOUCHER_NO: vf.VOUCHERNUMBER, VOUCHER_TYPE: vf.VOUCHERTYPENAME, PARTY_NAME: vf.PARTYLEDGERNAME ?? vf.PARTYNAME, ITEM_NAME: (l as Record<string, unknown>).STOCKITEMNAME, QTY: (l as Record<string, unknown>).BILLEDQTY ?? (l as Record<string, unknown>).ACTUALQTY, AMOUNT: (l as Record<string, unknown>).AMOUNT, ALTER_ID: vf.ALTERID, NARRATION: vf.NARRATION }));
  }
  return out;
}

/** Parse a CSV text (quoted fields, comma or semicolon / tab separated, first row = headers). */
export function parseCsv(text: string): Record<string, unknown>[] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].map((s) => [s, firstLine.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let cur: string[] = [];
  let field = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      cur.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      cur.push(field);
      rows.push(cur);
      cur = [];
      field = '';
    } else field += ch;
  }
  if (field || cur.length) {
    cur.push(field);
    rows.push(cur);
  }
  const [head, ...body] = rows.filter((r) => r.some((x) => x.trim() !== ''));
  if (!head) return [];
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.replace(/^﻿/, '').trim(), (r[i] ?? '').trim()])));
}
