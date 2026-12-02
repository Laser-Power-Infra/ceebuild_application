export {};
// Tally sync SQLite (ceebuild_tally_sync, Puja 02-12-2026) -> the app's tl_* tables, through the same importer
// as Tally export files (append by GUID, voucher from 01-04-2025, logged in tl_load_runs, nothing deleted).
// The sync tool numbers its reports differently (its T01 = purchase); this maps by table, not by code:
//   tool tl_sales -> app T01 | tl_purchase -> T05 | tl_jobwork_charges -> T06 | tl_receipts -> T09 |
//   tl_receivables -> T10 | tl_payables -> T11 | tl_stock_journal -> T14. Cancelled vouchers are skipped.
// Bank ledger / instrument / UTR are never read (no bank details in the app).
//
//   node --env-file=.env --conditions=react-server --import tsx scripts/tally_from_sqlite.ts <path/to/ceebuild_tally.db> [--apply]
import { DatabaseSync } from 'node:sqlite';
import path from 'path';

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const sum = (...v: unknown[]) => {
  const n = v.map(num).filter((x): x is number => x !== null && Number.isFinite(x));
  return n.length ? n.reduce((a, b) => a + b, 0) : null;
};
const head = (r: Row, voucherNo: unknown) => ({
  guid: r.guid,
  line_no: r.line_no,
  alter_id: r.alter_id,
  voucher_no: voucherNo,
  voucher_date: r.voucher_date,
  voucher_type: r.voucher_type,
  narration: r.narration,
});

const MAP: { code: string; table: string; snapshot?: boolean; row: (r: Row) => Row }[] = [
  {
    code: 'T01',
    table: 'tl_sales',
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
      tax_amount: sum(r.cgst, r.sgst, r.igst),
      voucher_total: r.total,
    }),
  },
  {
    code: 'T05',
    table: 'tl_purchase',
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
    row: (r) => ({
      ...head(r, r.voucher_no),
      party_name: r.party_ledger,
      bill_ref: r.against_invoice_no,
      amount: r.amount,
      tds_amount: r.tds_deducted,
      mode: r.bill_type,
    }),
  },
  {
    code: 'T14',
    table: 'tl_stock_journal',
    row: (r) => ({
      ...head(r, r.voucher_no),
      direction: r.role,
      item_name: r.consumed_item ?? r.produced_item ?? r.scrap_item,
      qty: r.weight_kg ?? r.consumed_qty ?? r.produced_qty ?? r.scrap_qty,
      uom: r.weight_kg != null ? 'KG' : r.unit,
      godown: r.godown,
    }),
  },
  { code: 'T10', table: 'tl_receivables', snapshot: true, row: (r) => ({ as_on_date: r.as_on_date, party_name: r.party_ledger, bill_ref: r.bill_no, bill_date: r.bill_date, due_date: r.due_date, bill_amount: r.bill_amount, pending_amount: r.pending_amount }) },
  { code: 'T11', table: 'tl_payables', snapshot: true, row: (r) => ({ as_on_date: r.as_on_date, party_name: r.party_ledger, bill_ref: r.bill_no, bill_date: r.bill_date, due_date: r.due_date, bill_amount: r.bill_amount, pending_amount: r.pending_amount }) },
];

async function main() {
  const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (!file) throw new Error('Give the path to ceebuild_tally.db');
  const apply = process.argv.includes('--apply');
  const { importTallyRows } = await import('../src/modules/finance/server/tallyImport');
  const db = new DatabaseSync(file, { readOnly: true });
  for (const m of MAP) {
    const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(m.table);
    if (!has) {
      console.log(`${m.code}: ${m.table} not in the sync DB – skipped`);
      continue;
    }
    const cancelled = m.snapshot ? '' : ' WHERE COALESCE(is_cancelled, 0) = 0';
    const src = db.prepare(`SELECT * FROM ${m.table}${cancelled}`).all() as Row[];
    if (src.length === 0) {
      console.log(`${m.code}: ${m.table} empty – nothing to load`);
      continue;
    }
    const rows = src.map(m.row);
    const res = await importTallyRows(m.code, rows, { source: 'FILE', fileName: path.basename(file), dryRun: !apply, byName: 'scripts/tally_from_sqlite.ts' });
    console.log(
      `${m.code} ${m.table} -> ${res.table}${apply ? ` (run ${res.runId})` : ' (DRY RUN)'}: read ${res.rowsIn} | inserted ${res.inserted} | updated ${res.updated} | unchanged ${res.unchanged} | before 01-04-2025 ${res.skippedBeforeFrom} | rejected ${res.rejected}`,
    );
    for (const e of res.errors.slice(0, 5)) console.log(`    row ${e.row}: ${e.error}`);
  }
  db.close();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
