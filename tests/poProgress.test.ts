import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RateRow } from '../src/lib/costing/calc';
import {
  RM_CREDIT_DAYS,
  addDays,
  computePoProgress,
  expectedCollection,
  galvPerKgBlack,
  interestOn,
  lotKg,
  rmRateOn,
  type PoProgressInput,
} from '../src/lib/costing/poProgress';

let id = 1;
const rate = (kind: string, value: number, unit: string, subject = 'DEFAULT', effectiveFrom = '2026-01-01'): RateRow => ({ id: id++, kind, subject, value, unit, effectiveFrom });

const rates = (): RateRow[] => [
  rate('RM_RATE', 50, 'Rs/kg', 'ISA50X50X6'),
  rate('RM_RATE', 60, 'Rs/kg', 'ISA50X50X6', '2026-11-01'),
  rate('RM_RATE', 55, 'Rs/kg', 'CHANNEL'),
  rate('FAB_RATE', 6, 'Rs/kg', 'CH_ANG'),
  rate('GALV_RATE', 20, 'Rs/kg black'),
  rate('ZINC_PCT', 5, '%'),
  rate('ZINC_RATE', 300, 'Rs/kg'),
  rate('GALV_TRANSPORT', 1, 'Rs/kg'),
  rate('FREIGHT_MT', 2000, 'Rs/MT', 'BIHAR'),
  rate('INTEREST_PCT', 1, '%'),
  rate('MIN_VA_PCT', 8, '%'),
];

const base = (): PoProgressInput => ({
  asOf: '2026-11-28',
  rates: rates(),
  galvanised: true,
  destState: 'BIHAR',
  planned: [{ sectionKey: 'ISA50X50X6', kg: 1000 }],
  plannedFallbackKg: 0,
  sectionKgm: { ISA50X50X6: 4.5, ISMC100X50: 9.56 },
  receipts: [],
  stockPulls: [],
  produced: [],
  galvOut: [],
  galvIn: [],
  dispatches: [],
  invoices: [],
  fabPerKg: null,
  boPerKg: null,
  quotedVaPct: 12,
  poLines: [{ id: 1, lineNo: 1, description: 'Structure', unit: 'MT', qty: 1.05, rate: 150000, value: null, quotedVaPct: null }],
  fallbackPoValue: null,
  deliveryDue: '2026-12-31',
  paymentTermsDays: 30,
});

test('lot weight: weighed kg, else measured length x nos x kg/m', () => {
  assert.equal(lotKg({ wtKg: 123, measuredLengthMm: 6000, nos: 10, sectionKey: 'ISA50X50X6' }, { ISA50X50X6: 4.5 }), 123);
  assert.equal(lotKg({ wtKg: null, measuredLengthMm: 6000, nos: 10, sectionKey: 'ISA50X50X6' }, { ISA50X50X6: 4.5 }), 270);
});

test('RM rate: rate in force on the date, size row then family row', () => {
  const rs = rates();
  assert.equal(rmRateOn(rs, 'ISA50X50X6', '2026-10-15')?.value, 50);
  assert.equal(rmRateOn(rs, 'ISA50X50X6', '2026-11-15')?.value, 60);
  assert.equal(rmRateOn(rs, 'ISMC100X50', '2026-11-15')?.value, 55);
  assert.equal(rmRateOn(rs, 'FLAT50X6', '2026-11-15'), null);
});

test('galvanising per kg black = labour + zinc % x zinc rate + transport', () => {
  assert.equal(galvPerKgBlack(rates(), '2026-11-28').value, 20 + 0.05 * 300 + 1);
  const galvUnit = [...rates().filter((r) => r.kind !== 'GALV_RATE'), rate('GALV_RATE', 20, 'Rs/kg galv')];
  assert.equal(galvPerKgBlack(galvUnit, '2026-11-28').value, 20 * 1.05 + 15 + 1);
});

test('interest: % per 30 days from payment to collection, to date capped at today', () => {
  const i = interestOn(30000, '2026-11-01', '2026-12-31', '2026-11-28', 1);
  assert.equal(i.toDate, 27 * 10);
  assert.equal(i.projected, 60 * 10);
  assert.deepEqual(interestOn(1000, '2026-12-01', '2026-11-01', '2026-11-28', 1), { toDate: 0, projected: 0 });
});

test('expected collection: last dispatch when fully dispatched, else delivery due (not before today)', () => {
  assert.equal(expectedCollection({ lastDispatch: '2026-11-20', fullyDispatched: true, deliveryDue: '2026-12-31', asOf: '2026-11-28', termsDays: 30 }).date, '2026-12-20');
  assert.equal(expectedCollection({ lastDispatch: '2026-11-20', fullyDispatched: false, deliveryDue: '2026-12-31', asOf: '2026-11-28', termsDays: 30 }).date, '2027-01-30');
  assert.equal(expectedCollection({ lastDispatch: null, fullyDispatched: false, deliveryDue: '2026-11-01', asOf: '2026-11-28', termsDays: 10 }).date, '2026-12-08');
});

test('nothing done yet: everything is estimate to complete at today rates', () => {
  const r = computePoProgress(base());
  assert.equal(r.total.costToDate, 0);
  // RM 1000 x 60 + fab 1000 x 6 + galv 1000 x 36 + freight 1.05 MT x 2000
  assert.equal(r.total.etc, 60000 + 6000 + 36000 + 2100);
  assert.equal(r.total.poValue, 157500);
  assert.equal(r.total.revenue, 157500);
  assert.equal(r.progress.costPct, 0);
  // ETC incurred today, collected 2026-12-31 + 30 = 2027-01-30: 63 days at 1%/30 (RM: 53 days, 10 days supplier credit).
  assert.equal(r.collection.date, '2027-01-30');
  assert.equal(r.total.interestToDate, 0);
  assert.ok(Math.abs(r.total.projectedInterest - ((44100 * 63 + 60000 * 53) / 30) * 0.01) < 0.05);
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].kg, 1050);
  assert.equal(r.lines[0].net, r.total.net);
});

test('actuals: receipt at receipt-date rate less debit, RM credit days, galv challan, dispatch freight', () => {
  const r = computePoProgress({
    ...base(),
    receipts: [
      { lotId: 7, receiptNo: 'R-1', date: '2026-10-20', sectionKey: 'ISA50X50X6', decision: 'ACCEPTED', wtKg: null, measuredLengthMm: 6000, nos: 40, debitAmount: null },
      { lotId: 8, receiptNo: 'R-1', date: '2026-10-20', sectionKey: 'ISA50X50X6', decision: 'DEBIT_NOTE', wtKg: 100, measuredLengthMm: 5900, nos: 4, debitAmount: 500 },
      { lotId: 9, receiptNo: 'R-2', date: '2026-10-20', sectionKey: 'ISA50X50X6', decision: 'REJECTED', wtKg: 999, measuredLengthMm: 6000, nos: 1, debitAmount: null },
    ],
    produced: [{ ref: 'Cutting 2026-11-02', date: '2026-11-02', kg: 500 }],
    galvOut: [{ ref: 'Challan G-1', date: '2026-11-10', kg: 400 }],
    galvIn: [{ ref: 'Challan G-1 IN', date: '2026-11-15', kg: 420 }],
    dispatches: [{ ref: 'Dispatch INV-1', date: '2026-11-20', kg: 420 }],
  });
  const rm = r.items.filter((i) => i.category === 'RM' && i.basis === 'ACTUAL');
  assert.equal(rm.length, 2);
  assert.equal(rm[0].kg, 1080);
  assert.equal(rm[0].amount, 1080 * 50);
  assert.equal(rm[0].payDate, addDays('2026-10-20', RM_CREDIT_DAYS));
  assert.equal(rm[0].rates[0].effectiveFrom, '2026-01-01');
  assert.equal(rm[1].amount, 100 * 50 - 500);
  // RM received 1180 kg > planned 1000: no RM balance left.
  assert.equal(r.items.filter((i) => i.category === 'RM' && i.basis === 'ETC').length, 0);
  const galv = r.items.find((i) => i.category === 'GALV' && i.basis === 'STANDARD')!;
  // Zinc is its own line since 05-12-2026: galvanising labour / transport + zinc = the same total.
  const zinc = r.items.find((i) => i.category === 'ZINC')?.amount ?? 0;
  assert.equal(Math.round((galv.amount + zinc) * 100) / 100, 400 * 36);
  assert.equal(r.items.find((i) => i.category === 'FREIGHT' && i.basis === 'STANDARD')!.amount, 840);
  assert.equal(r.progress.producedPct, 50);
  assert.equal(r.progress.dispatchedPct, 40);
  assert.ok(r.total.interestToDate > 0 && r.total.interestToDate < r.total.projectedInterest);
  assert.ok(r.ratesUsed.some((x) => x.kind === 'RM_RATE' && x.effectiveFrom === '2026-01-01'));
});

test('stock bars pulled are costed at the book rate', () => {
  const r = computePoProgress({ ...base(), stockPulls: [{ bookingId: 3, jobNo: 'J-1', date: '2026-11-05', sectionKey: 'ISA50X50X6', barLengthMm: 6000, barsPulled: 2 }] });
  const s = r.items.find((i) => i.category === 'RM_STOCK')!;
  assert.equal(s.kg, 54);
  assert.equal(s.amount, 54 * 60);
  assert.equal(s.ref, 'Job J-1 booking #3');
});

test('billed revenue replaces the PO value for the billed share; loss and below-min-VA flags', () => {
  const r = computePoProgress({
    ...base(),
    dispatches: [{ ref: 'D1', date: '2026-11-20', kg: 525 }],
    invoices: [{ invoiceNo: 'INV-1', date: '2026-11-20', amount: 20000, wtKg: 525 }],
  });
  assert.equal(r.total.billed, 20000);
  assert.equal(r.total.revenue, 20000 + 157500 * 0.5);
  assert.equal(r.total.loss, true);
  assert.equal(r.total.belowMinVa, true);
});

test('PO lines share the order cost by value; quoted margin and variance', () => {
  const r = computePoProgress({
    ...base(),
    poLines: [
      { id: 1, lineNo: 1, description: 'A', unit: 'MT', qty: 0.7, rate: 200000, value: null, quotedVaPct: 15 },
      { id: 2, lineNo: 2, description: 'B', unit: 'NOS', qty: 10, rate: 6000, value: null, quotedVaPct: null },
    ],
  });
  assert.equal(r.total.poValue, 200000);
  assert.equal(r.lines[0].share, 0.7);
  assert.equal(r.lines[0].kg, 700);
  assert.equal(r.lines[1].quotedVaPct, 12);
  assert.equal(r.lines[0].quotedVaPct, 15);
  assert.equal(r.lines[0].variancePct, Math.round((r.lines[0].netPct! - 15) * 100) / 100);
  const sumNet = r.lines.reduce((a, l) => a + l.net, 0);
  assert.ok(Math.abs(sumNet - r.total.net) < 0.05);
});
