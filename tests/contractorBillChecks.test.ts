import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractCat, expectedCats, rateCheck, stockChecks, type CheckLine } from '../src/lib/accounts/contractorBillChecks';

const L = (o: Partial<CheckLine>): CheckLine => ({ key: 1, date: '2026-09-10', size: '50X8', lengthMm: 357, nos: 1000, kg: 1000, rate: 1.7, amount: 1700, orderId: 5, ops: ['CROPPING'], routeSource: 'register', ...o });
const contract = [
  { item: 'Normal fabrication materials', process: 'CUTTING', rate: 1.6, from: '2026-04-01', to: null },
  { item: 'Clamp fabrication materials', process: null, rate: 1.7, from: '2026-04-01', to: null },
  { item: 'Radious clamp', process: null, rate: 1.8, from: '2026-04-01', to: null },
  { item: 'Welding fabrication', process: null, rate: 2.5, from: '2026-04-01', to: null },
  { item: '25x3 & 30x3 clamp fabrication', process: null, rate: 2.85, from: '2026-04-01', to: null },
];

test('contract categories from the line text', () => {
  assert.deepEqual(contract.map(contractCat), ['NORMAL', 'CLAMP', 'RADIUS', 'WELD', 'THIN_CLAMP']);
  assert.deepEqual(expectedCats('50X8', ['CROPPING', 'BENDING']), ['CLAMP', 'RADIUS']);
  assert.deepEqual(expectedCats('30X3', ['BENDING']), ['THIN_CLAMP', 'RADIUS', 'CLAMP']);
  assert.deepEqual(expectedCats('100X50', ['WELDING']), ['WELD']);
});

test('rate: bent clamp at 1.7 OK; plain cut billed as clamp = ABOVE with excess', () => {
  assert.equal(rateCheck(L({ ops: ['CROPPING', 'BENDING'] }), contract).state, 'OK');
  assert.equal(rateCheck(L({ ops: null }), contract).state, 'NO_ROUTE');
  const r = rateCheck(L({ ops: ['CROPPING', 'PUNCHING'] }), contract);
  assert.equal(r.state, 'ABOVE');
  assert.equal(r.expected, 1.6);
  assert.equal(r.excess, 100);
  assert.equal(rateCheck(L({ orderId: null }), contract).state, 'NO_ORDER');
  assert.equal(rateCheck(L({ amount: 2640, kg: 1012, rate: 6, nos: 440 }), contract).state, 'PIECE');
  assert.equal(rateCheck(L({ rate: 0 }), contract).state, 'NO_RATE');
});

test('stock: no inward, short, came cut, ok', () => {
  const lines = [L({ key: 1, date: '2026-09-04', size: 'Ø20MM', lengthMm: 2500, kg: 3050 }), L({ key: 2, kg: 1000 }), L({ key: 3, date: '2026-09-11', kg: 600 }), L({ key: 4, size: '100X50', lengthMm: 2200, kg: 500 })];
  const inward = [
    { date: '2026-09-01', size: 'FL50X8', kg: 1500, source: 'APP' as const, lengthMm: 6000, ref: 'r1' },
    { date: '2026-09-01', size: 'MS FLAT 50X8', kg: 1400, source: 'TALLY' as const, lengthMm: null, ref: 't1' },
    { date: '2026-09-02', size: 'ISMC100X50', kg: 900, source: 'APP' as const, lengthMm: 2200, ref: 'r2' },
  ];
  const s = stockChecks(lines, inward, 2);
  assert.equal(s.get(1)!.state, 'NO_RM');
  assert.equal(s.get(2)!.state, 'OK');
  assert.equal(s.get(3)!.state, 'SHORT'); // 1600 billed > 1500 came in (larger of app / Tally, not added)
  assert.equal(s.get(4)!.state, 'DIRECT_CUT');
});

test('stock before the records date is not judged; contract applied back is marked Assumed', () => {
  const s = stockChecks([L({ key: 1, date: '2026-09-04', size: 'Ø20MM', lengthMm: 2500 })], [], 2, '2026-11-24');
  assert.equal(s.get(1)!.state, 'BEFORE_RECORDS');
  const r = rateCheck(L({ date: '2026-05-05' }), contract.map((c) => ({ ...c, from: '2026-12-05' })));
  assert.equal(r.state, 'ABOVE');
  assert.match(r.note, /^Assumed/);
});

test('a contract line naming flat sizes applies only to those sizes', () => {
  const c2 = [
    { item: 'Clamp cutting, punching, bending (FB 65x6, 50x10, 50x8 & FB 50x6)', process: 'CLAMP_FAB', rate: 1.7, from: '2026-04-01', to: null },
    { item: 'Clamp cutting, punching, bending (FB 40x6, FB 40x5)', process: 'CLAMP_FAB', rate: 1.8, from: '2026-04-01', to: null },
  ];
  assert.equal(rateCheck(L({ rate: 1.8, amount: 1800, ops: ['BENDING'] }), c2).state, 'ABOVE');
  assert.equal(rateCheck(L({ size: '40X6', rate: 1.8, amount: 1800, ops: ['BENDING'] }), c2).state, 'OK');
});
