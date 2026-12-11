import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRmItem } from '../src/lib/finance/takeover';
import { matchReceipts, receiptGapDoc, steelLineKey, type FactoryReceipt, type TallyPurchase } from '../src/lib/finance/steelRecon';
import {
  MIS_CAT,
  cashCategory,
  lineValue,
  monthlyPurchaseMis,
  poBalanceValue,
  steelCategory,
  t05Coverage,
  tallyLineCategory,
  type MisAppReceipt,
  type MisTallyLine,
  type MonthlyMisInput,
} from '../src/lib/purchase/monthlyMis';

// Monthly purchase MIS (Puja 11-12-2026): Tally T05 basis + app receipts not yet booked = "bill pending" (added, marked).

const tl = (o: Partial<MisTallyLine> & { id: string; date: string }): MisTallyLine => ({
  guid: `G${o.id}`,
  voucherNo: `PV-${o.id}`,
  party: null,
  invoiceNo: null,
  orderRef: null,
  ledgerName: 'Purchase GST 18%',
  itemName: null,
  narration: null,
  qty: null,
  uom: null,
  amount: 0,
  rm: isRmItem(o.itemName ?? null),
  href: `/finance/tally?table=tl_purchase&id=${o.id}`,
  ...o,
});
const angle = steelCategory('ISA');
const flat = steelCategory('FLAT');
const rmReceipt = (o: Partial<MisAppReceipt> & { key: string; date: string; supplier: string; kg: number }): MisAppReceipt => ({
  kind: 'RM',
  doc: `RM receipt ${o.key}`,
  invoiceNo: null,
  poRef: null,
  amountRs: null,
  parts: [{ category: angle, kg: o.kg, value: null }],
  href: `/orders/1?tab=receipt`,
  gapDoc: receiptGapDoc({ receiptNo: o.key, invoiceNo: o.invoiceNo ?? null }),
  ...o,
});

test('categories of Tally purchase lines: steel family, bought-out, zinc, job work, freight, consumables, other', () => {
  const cat = (itemName: string | null, ledgerName: string | null = null) => tallyLineCategory({ itemName, ledgerName, narration: null, rm: isRmItem(itemName) }).label;
  assert.equal(cat('MS Angle 50x50x6'), 'Steel / RM – Angle');
  assert.equal(cat('MS FLAT'), 'Steel / RM – Flat'); // generic steel item: category only
  assert.equal(cat('HDG Bolt M16 x 50'), MIS_CAT.BOUGHT_OUT.label);
  assert.equal(cat('Zinc ingot 99.995'), 'Zinc');
  assert.equal(cat(null, 'Galvanising charges'), MIS_CAT.JOB_WORK.label);
  assert.equal(cat(null, 'Freight inward'), MIS_CAT.FREIGHT.label);
  assert.equal(cat('Welding electrode 3.15'), MIS_CAT.CONSUMABLE.label); // name reads as "ROD 3.15" – consumable words win
  assert.equal(cat(null, 'Purchase - Steel'), MIS_CAT.STEEL_UNMAPPED.label); // steel ledger, item not read as a section
  assert.equal(cat('Office stationery'), 'Other');
  assert.equal(tallyLineCategory({ itemName: 'MS STEEL SCRAP', ledgerName: null, narration: null, rm: false, notSteel: true }).label, 'Other'); // saved as not steel
  assert.equal(cashCategory('FASTENER').key, 'BOUGHT_OUT');
  assert.equal(cashCategory(null).key, 'OTHER');
});

test('T05 loaded for the month = the loaded vouchers span it; part month says up to which date', () => {
  assert.equal(t05Coverage('2026-12', { from: null, to: null }).loaded, false);
  const dec = t05Coverage('2026-12', { from: '2025-04-01', to: '2026-11-30' });
  assert.equal(dec.loaded, false);
  assert.match(dec.note, /Tally T05 not loaded/);
  const nov = t05Coverage('2026-11', { from: '2025-04-01', to: '2026-11-20' });
  assert.deepEqual([nov.loaded, nov.part], [true, true]);
  assert.match(nov.note, /up to 20-11-2026/);
  assert.equal(t05Coverage('2025-03', { from: '2025-04-01', to: '2026-11-30' }).loaded, false);
  assert.deepEqual([t05Coverage('2026-10', { from: '2025-04-01', to: '2026-11-30' }).loaded, t05Coverage('2026-10', { from: '2025-04-01', to: '2026-11-30' }).part], [true, false]);
});

test('PO rate value: Rs/kg × kg, Rs/no × qty, no rate = null; open PO balance value', () => {
  assert.equal(lineValue({ kg: 1000, qty: null, rate: 49.8, rateUnit: 'KG' }), 49800);
  assert.equal(lineValue({ kg: null, qty: 20, rate: 150, rateUnit: 'NOS' }), 3000);
  assert.equal(lineValue({ kg: 1000, qty: null, rate: null, rateUnit: 'KG' }), null);
  assert.deepEqual(
    poBalanceValue([
      { src: 'RM', balance: 2000, rate: 50, rateUnit: 'KG', kg: 5000, qty: 10 },
      { src: 'RM', balance: 500, rate: null, rateUnit: 'KG', kg: 500, qty: 2 },
      { src: 'BO', balance: 10, rate: 20, rateUnit: 'NOS', kg: null, qty: 100 },
      { src: 'BO', balance: 0, rate: null, rateUnit: 'NOS', kg: null, qty: 5 },
    ]),
    { value: 100200, noRateLines: 1 },
  );
});

test('received-not-booked matching: rule 3 (our PO no.) and rule 4 (cash amount) only for receipts that carry them', () => {
  const p = (key: string, o: Partial<TallyPurchase>): TallyPurchase => ({ key, voucherNo: key, date: '2026-11-27', party: 'Laser Bolts', invoiceNo: null, kg: 0, amount: 0, href: '', ...o });
  const r = (id: number, o: Partial<FactoryReceipt>): FactoryReceipt => ({ id, receiptNo: `R${id}`, date: '2026-11-26', supplier: 'Laser Bolts', invoiceNo: null, kg: 0, rate: null, href: '', ...o });
  const purchases = [p('V1', { orderRef: 'PO/77', amount: 10000 }), p('V2', { amount: 2950 })];
  const m = matchReceipts([r(1, { poRef: 'po-77' }), r(2, { amountRs: 3000 }), r(3, {})], purchases, (n) => n, 15, 2);
  assert.deepEqual(m.pairs.map((x) => [x.r.id, x.p[0].key, x.how]), [[1, 'V1', 'PO_REF'], [2, 'V2', 'AMOUNT']]);
  assert.deepEqual(m.receiptsOnly.map((x) => x.id), [3]);
  // amount outside the tolerance = not booked
  assert.equal(matchReceipts([r(2, { amountRs: 3500 })], [p('V2', { amount: 2950 })], (n) => n, 15, 2).pairs.length, 0);
});

const base = (): MonthlyMisInput => ({
  month: '2026-11',
  today: '2026-12-05',
  tally: {
    coverage: { from: '2025-04-01', to: '2026-12-04' },
    lastLoadAt: '2026-12-05T05:00:00.000Z',
    lines: [
      tl({ id: '1', date: '2026-11-26', party: 'AANCHAL ISPAT LTD', invoiceNo: 'INV-101', itemName: 'MS Angle 50x50x6', qty: 5, uom: 'MT', amount: 260000 }),
      tl({ id: '2', date: '2026-11-27', party: 'Laser Bolts', orderRef: 'PO-77', itemName: 'HDG Bolt M16 x 50', qty: 500, uom: 'NOS', amount: 10000 }),
      tl({ id: '3', date: '2026-11-28', party: 'Roadways', ledgerName: 'Freight inward', amount: 5000 }),
      tl({ id: '4', date: '2026-10-20', party: 'AANCHAL ISPAT LTD', invoiceNo: 'INV-090', itemName: 'MS Angle 50x50x6', qty: 1000, uom: 'KG', amount: 52000 }),
      tl({ id: '5', date: '2026-12-02', party: 'Bineet Steel', invoiceNo: 'INV-9', itemName: 'MS Flat 50x6', qty: 2000, uom: 'KG', amount: 104000 }),
    ],
  },
  receipts: [
    rmReceipt({ key: 'rc:1', date: '2026-11-25', supplier: 'Aanchal Ispat Ltd', invoiceNo: 'INV-101', kg: 5000 }),
    rmReceipt({ key: 'rc:2', date: '2026-11-28', supplier: 'Bineet Steel', invoiceNo: 'INV-9', kg: 2000, parts: [{ category: flat, kg: 2000, value: 100000 }] }),
    rmReceipt({ key: 'rc:3', date: '2026-11-29', supplier: 'Aanchal Ispat Ltd', invoiceNo: 'INV-555', kg: 3000, parts: [{ category: angle, kg: 2000, value: 100000 }, { category: flat, kg: 1000, value: null }] }),
    rmReceipt({ key: 'rc:4', date: '2026-11-10', supplier: 'Old Supplier', invoiceNo: 'X-1', kg: 800 }),
    { kind: 'BO', key: 'bo:1', doc: 'Bought-out HDG bolt · PO PO-77 · 500 received', date: '2026-11-26', supplier: 'Laser Bolts', invoiceNo: null, poRef: 'PO-77', kg: 0, amountRs: null, parts: [{ category: MIS_CAT.BOUGHT_OUT, kg: 0, value: 10000 }], href: '/purchase/section?v=lines' },
    { kind: 'CASH', key: 'cash:1', doc: 'Small cash buy CP/2026/0001 · grinding wheels', date: '2026-11-27', supplier: 'Local Hardware', invoiceNo: null, poRef: null, kg: 0, amountRs: 3000, parts: [{ category: MIS_CAT.CONSUMABLE, kg: 0, value: 3000 }], href: '/planning/purchase?x=cash' },
  ],
  grnLots: [
    { receiptKey: 'rc:1', receiptNo: '1', date: '2026-11-25', orderId: 1, poNumber: 'PO-A', supplier: 'Aanchal Ispat Ltd', section: 'ISA 50x50x6', kg: 5000, decision: 'ACCEPTED', due: '2026-11-20', href: '/orders/1?tab=receipt' },
    { receiptKey: 'rc:3', receiptNo: '3', date: '2026-11-29', orderId: 1, poNumber: 'PO-A', supplier: 'Aanchal Ispat Ltd', section: 'ISA 50x50x6', kg: 2000, decision: 'ACCEPTED', due: '2026-11-30', href: '/orders/1?tab=receipt' },
    { receiptKey: 'rc:3', receiptNo: '3', date: '2026-11-29', orderId: 1, poNumber: 'PO-A', supplier: 'Aanchal Ispat Ltd', section: 'Flat 50x6', kg: 1000, decision: 'ACCEPTED_REPLANNED', due: '2026-11-30', href: '/orders/1?tab=receipt' },
    { receiptKey: 'rc:3', receiptNo: '3', date: '2026-11-29', orderId: 1, poNumber: 'PO-A', supplier: 'Aanchal Ispat Ltd', section: 'Flat 50x6', kg: 300, decision: 'REJECTED', due: null, href: '/orders/1?tab=receipt' },
  ],
  poLines: [
    { key: 'RM:1', src: 'RM', orderId: 1, poNumber: 'PO-A', indentNo: 'IND-1', tallyPo: 'R-PO-138', vendor: 'Aanchal Ispat Ltd', poDate: '2026-11-03', deliveryDate: '2026-11-20', item: 'ISA 50x50x6 6000', kg: 8000, qty: 100, qtyUnit: 'Bars', rate: 49.8, rateUnit: 'KG', value: 398400, status: 'ORDERED', href: '/orders/1?tab=indent' },
    { key: 'RM:2', src: 'RM', orderId: 1, poNumber: 'PO-A', indentNo: 'IND-1', tallyPo: 'R-PO-138', vendor: 'Aanchal Ispat Ltd', poDate: '2026-11-03', deliveryDate: null, item: 'Flat 50x6 6000', kg: 1000, qty: 40, qtyUnit: 'Bars', rate: null, rateUnit: 'KG', value: null, status: 'ORDERED', href: '/orders/1?tab=indent' },
    { key: 'RM:3', src: 'RM', orderId: 1, poNumber: 'PO-A', indentNo: 'IND-0', tallyPo: 'R-PO-120', vendor: 'Aanchal Ispat Ltd', poDate: '2026-10-28', deliveryDate: null, item: 'x', kg: 500, qty: 5, qtyUnit: 'Bars', rate: 50, rateUnit: 'KG', value: 25000, status: 'RECEIVED', href: '' },
    { key: 'BO:1', src: 'BO', orderId: 1, poNumber: 'PO-A', indentNo: null, tallyPo: 'PO-77', vendor: 'Laser Bolts', poDate: '2026-11-20', deliveryDate: null, item: 'HDG bolt', kg: null, qty: 500, qtyUnit: 'Nos', rate: 20, rateUnit: 'NOS', value: 10000, status: 'RECEIVED', href: '' },
    { key: 'BO:2', src: 'BO', orderId: 1, poNumber: 'PO-A', indentNo: null, tallyPo: 'PO-78', vendor: 'Laser Bolts', poDate: '2026-11-21', deliveryDate: null, item: 'washer', kg: null, qty: 5, qtyUnit: 'Nos', rate: null, rateUnit: 'NOS', value: null, status: 'CANCELLED', href: '' },
  ],
  pending: {
    asOf: '2026-11-30',
    rows: [
      { tallyPo: 'R-PO-138', vendor: 'Aanchal Ispat Ltd', poDate: '2026-11-03', deliveryDate: '2026-11-20', state: 'OVERDUE', orderedKg: 9000, receivedKg: 7000, balanceKg: 2000, balanceValue: 49800, noRateLines: 1, lines: 2 },
      { tallyPo: 'R-PO-140', vendor: 'Bineet Steel', poDate: '2026-11-25', deliveryDate: '2026-12-10', state: 'ON_TIME', orderedKg: 3000, receivedKg: 0, balanceKg: 3000, balanceValue: 150000, noRateLines: 0, lines: 1 },
    ],
  },
  cash: [
    { key: 'cash:1', buyNo: 'CP/2026/0001', kind: 'SMALL_CASH', date: '2026-11-27', vendor: 'Local Hardware', items: 'grinding wheels', amount: 3000, status: 'APPROVED' },
    { key: 'cash:2', buyNo: 'EP/2026/0001', kind: 'EMERGENCY', date: '2026-11-28', vendor: 'X', items: 'gas', amount: 9000, status: 'REJECTED' },
  ],
  partyOf: (n) => (n && /aanchal/i.test(n) ? 'Aanchal Ispat Limited' : n),
  isRm: isRmItem,
  matchDays: 15,
  qtyTolPct: 1,
  lateDays: 3,
  stockFrom: '2026-11-24',
});

test('November: Tally booked + app receipts not booked (bill pending) added and marked; next-month booking is not pending', () => {
  const m = monthlyPurchaseMis(base());
  assert.equal(m.tally.loaded, true);
  // booked = the 3 November vouchers (October / December lines are other months)
  assert.deepEqual(m.purchases.booked, { vouchers: 3, lines: 3, value: 275000, kg: 5000, steelKg: 5000, noQtyLines: 2 });
  // rc:1 booked (same invoice), rc:2 booked in December (still not pending), bo:1 booked by our PO no.;
  // rc:3 + the cash buy are bill pending; rc:4 is before the stock-from date (information only)
  assert.deepEqual(m.purchases.pendingItems.map((p) => [p.key, p.value, p.noRateKg]), [['cash:1', 3000, 0], ['rc:3', 100000, 1000]]);
  assert.equal(m.purchases.pending.kg, 3000);
  assert.equal(m.purchases.pending.value, 103000);
  assert.equal(m.purchases.pending.noRateKg, 1000);
  assert.equal(m.purchases.pending.oldestDays, 8);
  assert.match(m.purchases.pending.text!, /incl\. 3\.00 MT \/ Rs 1,03,000 bill pending \(1 RM receipt, 1 cash buy, oldest 8 days\) – 1\.00 MT rate not set/);
  assert.deepEqual(m.purchases.beforeApp, { count: 1, kg: 800 });
  assert.deepEqual(m.purchases.total, { value: 378000, kg: 8000 });
  // by supplier: Aanchal booked + pending (Tally name and app name merge through the party map)
  const a = m.purchases.bySupplier[0];
  assert.equal(a.label, 'Aanchal Ispat Limited');
  assert.deepEqual([a.vouchers, a.bookedValue, a.pendingItems, a.pendingValue, a.pendingNoRateKg, a.totalValue, a.totalKg], [1, 260000, 1, 100000, 1000, 360000, 8000]);
  // by category: the flat lot without a rate is in MT, not in Rs
  const fl = m.purchases.byCategory.find((r) => r.key === 'STEEL:FLAT')!;
  assert.deepEqual([fl.bookedValue, fl.pendingKg, fl.pendingValue, fl.pendingNoRateKg, fl.totalKg], [0, 1000, 0, 1000, 1000]);
  assert.equal(m.purchases.byCategory.find((r) => r.key === 'FREIGHT')!.bookedValue, 5000);
  // list total = figure
  assert.equal(m.purchases.byCategory.reduce((t, r) => t + (r.totalValue ?? 0), 0), m.purchases.total.value);
  // GRN: on time 2 of 3 dated lots (25-11 vs due 20-11 + 3 days is late), rejected lot counted
  assert.deepEqual([m.grn.receipts, m.grn.lots, m.grn.kg, m.grn.timedLots, m.grn.onTimeLots, m.grn.onTimePct], [2, 4, 8300, 3, 2, 67]);
  assert.equal(m.grn.decisions.find((d) => d.decision === 'REJECTED')!.pct, 25);
  assert.deepEqual(m.grn.rows.map((r) => [r.key, r.booked?.voucherNo ?? null, r.billPending]), [['rc:1', 'PV-1', false], ['rc:3', null, true]]);
  assert.equal(m.grn.bySupplier[0].rejectedLots, 1);
  // POs placed in November: cancelled and October lines out; no rate = rate not set
  assert.deepEqual([m.pos.lines, m.pos.pos, m.pos.rmKg, m.pos.rmValue, m.pos.rmNoRateLines, m.pos.rmNoRateKg, m.pos.boLines, m.pos.boValue], [3, 2, 9000, 398400, 1, 1000, 1, 10000]);
  assert.deepEqual([m.open.pos, m.open.overdue, m.open.kg, m.open.balanceValue, m.open.noRateLines], [2, 1, 5000, 199800, 1]);
  // cash: rejected left out; the small cash buy is bill pending
  assert.deepEqual(m.cash.smallCash, { count: 1, amount: 3000 });
  assert.deepEqual(m.cash.emergency, { count: 0, amount: 0 });
  assert.equal(m.cash.billPending, 1);
});

test('a receipt explained by a Fix on the steel check is not bill pending', () => {
  const i = base();
  i.closedKeys = new Set([steelLineKey({ kind: 'PURCHASE_NOT_IN_TALLY', doc: receiptGapDoc({ receiptNo: 'rc:3', invoiceNo: 'INV-555' }) })]);
  const m = monthlyPurchaseMis(i);
  assert.equal(m.purchases.explained, 1);
  assert.deepEqual(m.purchases.pendingItems.map((p) => p.key), ['cash:1']);
});

test('month without Tally T05: Tally part "–", app receipts all bill pending, total not known', () => {
  const i = base();
  i.month = '2026-12';
  i.today = '2026-12-11';
  i.tally.coverage = { from: '2025-04-01', to: '2026-11-30' };
  i.tally.lines = i.tally.lines.filter((l) => l.date <= '2026-11-30');
  i.receipts = [rmReceipt({ key: 'rc:9', date: '2026-12-03', supplier: 'Bineet Steel', invoiceNo: 'INV-20', kg: 1500, parts: [{ category: flat, kg: 1500, value: 78000 }] })];
  const m = monthlyPurchaseMis(i);
  assert.equal(m.tally.loaded, false);
  assert.match(m.tally.note, /Tally T05 not loaded/);
  assert.equal(m.purchases.booked, null);
  assert.deepEqual(m.purchases.total, { value: null, kg: null });
  assert.equal(m.purchases.pending.items, 1);
  assert.match(m.purchases.pending.text!, /Tally T05 not loaded/);
  const row = m.purchases.bySupplier[0];
  assert.deepEqual([row.label, row.bookedValue, row.pendingValue, row.totalValue], ['Bineet Steel', null, 78000, null]);
  assert.equal(m.purchases.lines.length, 0);
});
