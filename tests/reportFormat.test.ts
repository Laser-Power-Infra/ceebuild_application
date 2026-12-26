import test from 'node:test';
import assert from 'node:assert/strict';
import { callScope, materialOf, offeredOf, reportMissing, rowsOffered, micronRange, withLive, type OfferMark, type ReportMaterial } from '../src/lib/inspection/reportFormat';
const mats: ReportMaterial[] = [
  { name: 'Billable', orderId: 1, unit: 'MT', callQty: 10 },
  { name: 'Non billable', orderId: 1, unit: 'MT', callQty: 5, marks: ['8DCL-1'] },
  { name: 'Pipe earth', orderId: 2, unit: 'Set', callQty: 600 },
];
const m = (o: Partial<OfferMark>): OfferMark => ({ orderId: 1, markNo: 'X', description: '', section: '', lengthMm: 1, unitWtKg: 2, bomQty: 10, offered: 10, ...o });
test('marks go to their material, else to the rest of the order', () => {
  assert.equal(materialOf(m({ markNo: '8dcl-1' }), mats), 1);
  assert.equal(materialOf(m({ markNo: 'DP-6' }), mats), 0);
  assert.equal(materialOf(m({ orderId: 2 }), mats), 2);
});
test('offered qty: MT from pieces, sets only when complete', () => {
  assert.equal(offeredOf(mats[0], [m({ offered: 500, unitWtKg: 2.5 })]), 1.25);
  assert.equal(offeredOf(mats[2], [m({ bomQty: 600, offered: 600 }), m({ bomQty: 1200, offered: 1000 })]), 500);
});
test('a report without entered results is never complete', () => {
  const miss = reportMissing({ noaNo: '1', materials: mats });
  assert.ok(miss.includes('Visual Examination') && miss.includes('Quantity accepted') && miss.some((x) => x.includes('micron')));
});
test('per set: bought parts follow the complete sets, counted on the sets of the order', () => {
  const pipe = { name: 'Pipe earth', orderId: 2, unit: 'Set', callQty: 600, orderQty: 805 };
  const rows = [m({ markNo: 'PI', bomQty: 805, offered: 600 }), m({ markNo: 'HBN', bomQty: 1610, offered: 1610 })];
  assert.equal(offeredOf(pipe, rows), 600);
  assert.deepEqual(rowsOffered(pipe, rows).map((r) => r.offered), [600, 1200]);
});
test('readings fill the report; a typed value wins; no reading stays blank', () => {
  assert.equal(micronRange([102, 86, NaN, 0, 95]), '86-102');
  assert.equal(micronRange([]), null);
  const d = withLive({ officer: 'A', zincMicron: '' }, { officer: 'B', zincMicron: '86-102' });
  assert.equal(d.officer, 'A');
  assert.equal(d.zincMicron, '86-102');
  assert.equal(withLive({}, {}).zincMicron, undefined);
});

test('the inspection call is the scope: its marks, summed pieces and MT', () => {
  const s = callScope(2, [{ markNo: 'a', inspQty: 9, inspKg: 112.1 }, { markNo: 'A', inspQty: 3, inspKg: 37.4 }, { markNo: 'B', inspQty: 0, inspKg: 0 }])!;
  assert.deepEqual([...s.qty], [['A', 12]]);
  assert.equal(s.material.callQty, 0.15);
  assert.deepEqual(s.material.marks, ['A']);
  assert.equal(callScope(2, []), null);
});
