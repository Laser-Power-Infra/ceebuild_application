import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TALLY_REPORTS, mapTallyRow, mapTallyRows, reportKeys } from '../src/lib/finance/tally';
import { RAW_ONLY_KEYS, SYNC_MAP, lastSyncDate, mapSyncRows, syncAge, tallySyncUrl } from '../src/lib/finance/tallySyncMap';
import { coverageOf } from '../src/lib/finance/tallyCoverage';

const by = (code: string) => SYNC_MAP.find((m) => m.code === code)!;
const one = (code: string, src: Record<string, unknown>, asOnDate?: string) => {
  const rows = mapSyncRows(by(code), [src]);
  return mapTallyRow(code, rows[0], { asOnDate });
};
const V = { guid: 'g-1', line_no: 1, alter_id: 19571, voucher_type: 'X', is_cancelled: 0 };

test('all 18 of Puja\'s reports have an app table and a sync mapping', () => {
  const specs = new Set(Object.values(TALLY_REPORTS).map((r) => r.spec));
  assert.equal(specs.size, 19);
  for (let i = 1; i <= 19; i++) assert.ok(specs.has(`T${String(i).padStart(2, '0')}`), `T${i}`);
  for (const m of SYNC_MAP) {
    const def = TALLY_REPORTS[m.code];
    assert.ok(def, m.code);
    assert.equal(def.syncTable, m.table, `${m.code} sync table`);
    assert.equal(def.kind, m.kind, `${m.code} kind`);
  }
  assert.equal(SYNC_MAP.length, Object.keys(TALLY_REPORTS).length, 'every app report is loaded from the sync DB');
  // App table names are unique.
  assert.equal(new Set(Object.values(TALLY_REPORTS).map((r) => r.table)).size, Object.keys(TALLY_REPORTS).length);
});

test('sync mapping: every mapped column exists in the report definition', () => {
  const sample: Record<string, unknown> = new Proxy({}, { get: (_, k) => (String(k).includes('date') ? '2026-05-01' : String(k).match(/qty|amount|rate|kg|total|gst|tds|conversion|km|alter|line/) ? 1 : 'x') });
  for (const m of SYNC_MAP) {
    const cols = new Set(TALLY_REPORTS[m.code].cols.map((c) => c.col));
    for (const k of Object.keys(m.row(sample))) if (!RAW_ONLY_KEYS.has(k)) assert.ok(cols.has(k), `${m.code}: ${k} is not a column of ${TALLY_REPORTS[m.code].table}`);
  }
});

test('T02 PO lines: order date is the voucher date, ordered qty kept, cancelled dropped', () => {
  const src = { ...V, voucher_type: 'Purchase Order', order_no: 'CB-PO/1/2026-27', order_date: '2026-04-04', supplier_ledger: 'S.B.Industries', stock_item: '18X27MM SLOT PUNCH', godown: 'Main Location', ordered_qty: 20, unit: 'NOS', rate: 430, amount: 8600, due_date: '2026-04-04' };
  const r = one('T02', src);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.row.voucher_date, '2026-04-04');
    assert.equal(r.row.voucher_no, 'CB-PO/1/2026-27');
    assert.equal(r.row.order_ref, 'CB-PO/1/2026-27');
    assert.equal(r.row.qty, 20);
    assert.equal(r.row.party_name, 'S.B.Industries');
  }
  assert.equal(mapSyncRows(by('T02'), [{ ...src, is_cancelled: 1 }]).length, 0);
});

test('T02O / T08O outstanding: snapshot on the last sync date, keyed by order + party + item', () => {
  const r = one('T02O', { order_no: '1', order_date: '2026-04-04', supplier_ledger: 'J.J.ELECTRIC SERVICE', stock_item: 'REPAIR SLEEVES', unit: null, rate: null, due_date: '2026-04-04', ordered_qty: null, received_qty: 0, pending_qty: null }, '2026-12-02');
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.row.as_on_date, '2026-12-02');
    assert.deepEqual(reportKeys(TALLY_REPORTS.T02O), ['as_on_date', 'order_no', 'party_name', 'item_name']);
  }
  assert.ok(!one('T08O', { order_no: 'SO1', buyer_ledger: 'K.G.N. Trading', stock_item: 'ACSR' }).ok, 'needs the as-on date');
  assert.equal(lastSyncDate([{ status: 'ok', finished_at: '2026-12-02 14:22:39' }, { status: 'failed', finished_at: '2026-12-03 01:00:00' }, { status: 'ok', finished_at: '2026-12-01 23:10:00' }]), '2026-12-02');
  assert.equal(lastSyncDate([]), null);
  // A "warning" run finished and wrote its data: it moves the as-on date (PO / SO outstanding were stuck at the last "ok" run).
  const log = [{ status: 'ok', finished_at: '2026-12-21 10:00:07' }, { status: 'warning', finished_at: '2026-12-22 18:00:10' }, { status: 'error', finished_at: '2026-12-23 02:00:00' }];
  assert.equal(lastSyncDate(log), '2026-12-22');
  // Age of the sync copy (finished_at is IST): 19-12-2026 07:00 IST against a last run of 17-12 11:04 = 43.9 h = stale at 24 h.
  const old = syncAge([{ status: 'ok', finished_at: '2026-12-17 11:04:00' }], new Date('2026-12-19T07:00:00+05:30'));
  assert.equal(old?.at, '2026-12-17 11:04');
  assert.ok(old && Math.abs(old.hours - 43.93) < 0.01);
  assert.ok((syncAge(log, new Date('2026-12-23T07:00:00+05:30'))?.hours ?? 99) < 24);
  assert.equal(syncAge([{ status: 'error', finished_at: '2026-12-23 02:00:00' }]), null);
});

test('T04 / T07 / T15 / T18 vouchers map to the app columns', () => {
  const dn = one('T04', { ...V, voucher_date: '2026-04-10', voucher_no: '1/26-27', note_type: 'Debit Note', party_ledger: 'AANCHAL ISPAT LIMITED', party_side: 'supplier', against_invoice_no: '1/25-26', stock_item: 'MS Channel', qty: 710, unit: 'kg', rate: 49.2, amount: 34932, reason_narration: 'Being Debit Note issued' });
  assert.ok(dn.ok && dn.row.against_ref === '1/25-26' && dn.row.narration === 'Being Debit Note issued' && dn.row.amount === 34932);
  const del = one('T07', { ...V, voucher_date: '2026-04-01', voucher_no: '1/26-27', buyer_ledger: 'LASER', buyer_order_no: 'N225Y-00004', vehicle_no: 'WB11P6805', stock_item: 'GI Flat', qty: 1000, unit: 'KGS', weight_kg: 1000 });
  assert.ok(del.ok && del.row.order_ref === 'N225Y-00004' && del.row.vehicle_no === 'WB11P6805' && del.row.weight_kg === 1000);
  const sc = one('T15', { ...V, voucher_date: '2026-04-02', invoice_no: 'CB/6/2026-27', buyer_ledger: 'VIKAS CASTINGS', scrap_item: 'M S Scrap', qty: 2910, unit: 'kg', weight_kg: 2910, rate: 28.6, amount: 83226 });
  assert.ok(sc.ok && sc.row.voucher_no === 'CB/6/2026-27' && sc.row.item_name === 'M S Scrap');
  const ew = one('T18', { ...V, invoice_no: 'CB/1/2026-27', invoice_date: '2026-04-01', buyer_ledger: 'LASER', eway_bill_no: null, vehicle_no: 'WB11P6805', irn: '9a33db', ack_no: '182622116773608', ack_date: '2026-04-01' });
  assert.ok(ew.ok && ew.row.voucher_date === '2026-04-01' && ew.row.eway_bill_no === null && ew.row.irn === '9a33db');
  // from 01-04-2025 still applies
  const old = mapSyncRows(by('T15'), [{ ...V, voucher_date: '2025-03-31', invoice_no: 'x' }]);
  assert.equal(mapTallyRows('T15', old).skipped, 1);
});

test('T13 stock snapshot and T16 / T17 masters', () => {
  const st = one('T13', { as_on_date: '2026-12-02', godown: 'ALL', stock_group: 'CONSUMABLES', stock_item: 'GRINDER MOTOR', opening_qty: 0, closing_qty: 0, unit: 'pcs' });
  assert.ok(st.ok && st.row.item_name === 'GRINDER MOTOR' && st.row.godown === 'ALL');
  const noGodown = one('T13', { as_on_date: '2026-12-02', stock_item: 'X' });
  assert.ok(noGodown.ok && noGodown.row.godown === '', 'empty key part stored as empty text');
  const led = one('T16', { guid: 'f669', ledger_name: 'AANCHAL ISPAT LIMITED', group_name: 'Sundry Creditors', primary_group: 'Sundry Creditors', gstin: '19AAACV8542M1ZQ', pan: 'AAACV8542M', state: 'West Bengal', bank_account_no: '1234567890', ifsc: 'SBIN0000001' });
  assert.ok(led.ok);
  if (led.ok) {
    assert.equal(led.row.gstin, '19AAACV8542M1ZQ');
    assert.equal(led.row.pan, 'AAACV8542M');
    const all = JSON.stringify(led.row);
    assert.ok(!all.includes('1234567890') && !all.includes('SBIN'), 'no bank details stored');
  }
  // Even a direct export with bank columns keeps none of them.
  const direct = mapTallyRow('T16', { 'Ledger Name': 'X', 'Bank Account No': '999', IFSC: 'HDFC0001', GSTIN: '19AB' });
  assert.ok(direct.ok && !JSON.stringify(direct.row).includes('999') && !JSON.stringify(direct.row).includes('HDFC'));
  const item = one('T17', { guid: 'g', stock_item: 'GI Flat 65X12', stock_group: 'RM', unit: 'kg', alternate_unit: 'mtr', conversion: 6.123, hsn: '7308', gst_rate: 18 });
  assert.ok(item.ok && item.row.item_name === 'GI Flat 65X12' && item.row.alt_uom === 'mtr' && item.row.gst_rate === 18);
  assert.ok(!mapTallyRow('T17', { alias: 'x' }).ok, 'master needs its name');
});

test('coverage: missing with reason, partial before 01-04-2026, ok', () => {
  const notes = [
    { reportCode: 'ALL', note: 'no FY 2025-26 vouchers', notUsedInTally: false },
    { reportCode: 'T03', note: 'Receipt Notes are not used in Tally', notUsedInTally: true },
  ];
  const grn = coverageOf({ code: 'T03', spec: 'T03', kind: 'VOUCHER', rows: 0, from: null, to: null, lastRun: { at: '2026-12-02T20:00:00Z', rowsIn: 0 } }, notes);
  assert.equal(grn.state, 'MISSING');
  assert.ok(grn.notUsedInTally && grn.reasons[0].includes('Receipt Notes'));
  const jw = coverageOf({ code: 'T12', spec: 'T12', kind: 'VOUCHER', rows: 0, from: null, to: null, lastRun: { at: '2026-12-02T20:00:00Z', rowsIn: 0 } }, notes);
  assert.equal(jw.state, 'MISSING');
  assert.match(jw.reasons[0], /found 0 rows/);
  const never = coverageOf({ code: 'T04', spec: 'T04', kind: 'VOUCHER', rows: 0, from: null, to: null, lastRun: null }, notes);
  assert.match(never.reasons[0], /Not loaded yet/);
  const sales = coverageOf({ code: 'T01', spec: 'T06', kind: 'VOUCHER', rows: 327, from: '2026-04-01', to: '2026-11-21', lastRun: null }, notes);
  assert.equal(sales.state, 'PARTIAL');
  assert.match(sales.reasons[0], /No vouchers before 01-04-2026/);
  assert.ok(sales.reasons.includes('no FY 2025-26 vouchers'));
  assert.equal(coverageOf({ code: 'T05', spec: 'T01', kind: 'VOUCHER', rows: 5, from: '2025-04-03', to: '2026-11-30', lastRun: null }, notes).state, 'OK');
  assert.equal(coverageOf({ code: 'T13', spec: 'T13', kind: 'SNAPSHOT', rows: 786, from: '2026-12-02', to: '2026-12-02', lastRun: null }, notes).state, 'OK');
  assert.equal(coverageOf({ code: 'T16', spec: 'T16', kind: 'MASTER', rows: 472, from: null, to: null, lastRun: null }, notes).state, 'OK');
});

test('sync DB url: own key first, else the app DB on the same server with the sync DB name', () => {
  assert.equal(tallySyncUrl({ TALLY_SYNC_DB_URL: '"postgresql://a:b@h:5432/x"', DATABASE_URL: 'postgresql://u:p@h:5432/app' }), 'postgresql://a:b@h:5432/x');
  assert.equal(tallySyncUrl({ DATABASE_URL: '"postgresql://u:p@192.168.1.190:5432/ceebuild-items?schema=public"' }), 'postgresql://u:p@192.168.1.190:5432/ceebuild_tally_data');
  assert.equal(tallySyncUrl({ DATABASE_URL: 'postgresql://u:p@h:5432/app', TALLY_SYNC_DB_NAME: 'other' }), 'postgresql://u:p@h:5432/other');
  assert.equal(tallySyncUrl({}), '');
});

test('T09 receipts: an amount missing from an earlier load is filled on the same ALTERID', () => {
  assert.deepEqual(TALLY_REPORTS.T09.fillCols, ['amount', 'tds_amount', 'bill_ref']);
});