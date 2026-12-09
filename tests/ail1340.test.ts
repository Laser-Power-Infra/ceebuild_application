import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyRevision, barsByOrder, cutsPerBar, invoiceVsEntered, ismcInside, poBalance, provisionalBars, relotPlan, revisionWithoutLine, sameAllocation, sharesOverLots, sharesOverLotsOwnFirst, splitRevisionByNeed, spreadBars, typedWeightFix, type EnteredLot, type InvLine } from '../src/lib/rm/ail1340';

test('6100 plan 72 OZ / 124 ADV / 1 free over lots per indent line: own order first, totals kept', () => {
  const lots = [
    { lotId: 13, nos: 6, orderId: 9 }, { lotId: 14, nos: 12, orderId: 9 }, { lotId: 15, nos: 2, orderId: 9 },
    { lotId: 16, nos: 9, orderId: 12 }, { lotId: 17, nos: 19, orderId: 12 }, { lotId: 18, nos: 149, orderId: 12 },
  ];
  const m = sharesOverLotsOwnFirst(lots, [{ orderId: 9, bars: 72 }, { orderId: 12, bars: 124 }, { orderId: null, bars: 1 }]);
  const tot = (o: number | null) => [...m.values()].flat().filter((x) => x.orderId === o).reduce((a, x) => a + x.bars, 0);
  assert.equal(tot(9), 72);
  assert.equal(tot(12), 124);
  assert.equal(tot(null), 1);
  assert.deepEqual(m.get(13), [{ orderId: 9, bars: 6 }]);
  for (const l of lots) assert.equal(m.get(l.lotId)!.reduce((a, x) => a + x.bars, 0), l.nos);
  assert.equal(sameAllocation([{ orderId: 9, bars: 6, basis: 'MANUAL' }], [{ orderId: 9, bars: 6 }]), true);
  assert.equal(sameAllocation([{ orderId: 9, bars: 6, basis: 'INDENT' }], [{ orderId: 9, bars: 6 }]), false);
});

test('length correction weight: typed in MT → kg, plausible kept, other dropped', () => {
  assert.deepEqual(typedWeightFix(1.25, 5680, 70, 3.14, 25), { kg: 1250, typed: 1.25, how: 'MT' });
  assert.equal(typedWeightFix(1250, 5680, 70, 3.14, 25).how, 'OK');
  assert.equal(typedWeightFix(50, 5680, 70, 3.14, 25).how, 'DROPPED');
  assert.equal(typedWeightFix(null, 5680, 70, 3.14, 25).how, 'NONE');
});

test('revision 5500 × 15, 5700 × 31, 5900 × 5 split over two orders by need, totals kept', () => {
  const r = splitRevisionByNeed({ 5500: 15, 5700: 31, 5900: 5, 6000: 0 }, [{ orderId: 9, kg: 1000 }, { orderId: 12, kg: 3000 }]);
  const sum = (len: number) => r.filter((x) => x.lengthMm === len).reduce((a, x) => a + x.bars, 0);
  assert.equal(sum(5500), 15);
  assert.equal(sum(5700), 31);
  assert.equal(sum(5900), 5);
  assert.equal(sum(6000), 0);
  assert.deepEqual(r.filter((x) => x.lengthMm === 5700), [{ orderId: 9, lengthMm: 5700, bars: 8 }, { orderId: 12, lengthMm: 5700, bars: 23 }]);
  assert.deepEqual(splitRevisionByNeed({ 5500: 3 }, [{ orderId: 9, kg: 0 }, { orderId: 12, kg: 0 }]), [{ orderId: 9, lengthMm: 5500, bars: 3 }]);
});

test('provisional bars on the invoice weight: 4250 kg ≈ 197 bars of 21.55 kg', () => {
  assert.equal(provisionalBars(4250, 6100, 3.5325), 197);
  assert.equal(Math.round(6.1 * 3.5325 * 100) / 100, 21.55);
});

test('count re-spread corrects the same lots (no duplicate)', () => {
  const r = relotPlan([{ lotId: 10, lineId: 1, nos: 15 }, { lotId: 11, lineId: 2, nos: 31 }, { lotId: 12, lineId: 3, nos: 151 }], [{ id: 1, nos: 15 }, { id: 2, nos: 31 }, { id: 3, nos: 140 }]);
  assert.deepEqual(r, { updates: [{ lotId: 12, from: 151, nos: 140 }], deletes: [], creates: [] });
  const s = relotPlan([{ lotId: 10, lineId: 1, nos: 15 }, { lotId: 11, lineId: 2, nos: 5 }], [{ id: 1, nos: 12 }, { id: 3, nos: 2 }]);
  assert.deepEqual(s, { updates: [{ lotId: 10, from: 15, nos: 12 }], deletes: [11], creates: [{ lineId: 3, nos: 2 }] });
});

test('ISMC 227 inside the 545 when a receipt behind it carries invoice 1340 or its vehicle on 04-12', () => {
  const inv = { no: 'AIL/P/26-27/1340', vehicle: 'WB19J5093', date: '2026-12-04' };
  assert.equal(ismcInside([{ receiptNo: 'R1', invoiceNo: 'AIL/P/26-27/1344', vehicleNo: 'WB11', date: '2026-12-05' }, { receiptNo: 'R2', invoiceNo: 'ail-p-26-27-1340', vehicleNo: null, date: '2026-12-04' }], inv).inside, true);
  assert.equal(ismcInside([{ receiptNo: 'R2', invoiceNo: null, vehicleNo: 'WB 19 J 5093', date: '2026-12-04' }], inv).inside, true);
  assert.equal(ismcInside([{ receiptNo: 'R2', invoiceNo: null, vehicleNo: 'WB 19 J 5093', date: '2026-12-05' }], inv).inside, false);
});

const INV: InvLine[] = [
  { no: 1, sectionKey: 'FL50X8', label: 'Flat 50x8', lengthMm: 5770, pcs: 106, kg: 1920 },
  { no: 2, sectionKey: 'FL50X8', label: 'Flat 50x8', lengthMm: 5680, pcs: 70, kg: 1250 },
  { no: 3, sectionKey: 'FL50X8', label: 'Flat 50x8', lengthMm: 5525, pcs: 27, kg: 490 },
  { no: 4, sectionKey: 'FL75X6', label: 'Flat 75x6', lengthMm: 6100, pcs: null, kg: 4250 },
  { no: 5, sectionKey: 'ISMC75X40', label: 'ISMC 75x40', lengthMm: 5910, pcs: 227, kg: 9550 },
];
const lot = (lotId: number, sectionKey: string, len: number, nos: number, tag: EnteredLot['tag'] = 'GRN'): EnteredLot => ({ lotId, receiptNo: tag === 'GRN' ? 'GRN-1' : 'R-X', sectionKey, orderedLengthMm: len, measuredLengthMm: len, nos, tag });

test('invoice 1340: lines entered at the indent length, missing lines, ISMC unclear', () => {
  const r = invoiceVsEntered(INV, [lot(1, 'FL50X8', 5560, 27), lot(2, 'FL50X8', 5720, 70), lot(3, 'ISMC75X40', 5920, 545, 'NONE')], 100);
  assert.deepEqual(r.map((x) => x.status), ['MISSING', 'ENTERED', 'ENTERED', 'MISSING', 'UNCLEAR']);
  assert.equal(r[1].lots[0].lotId, 2);
  assert.equal(r[1].lengthToCorrect.length, 1); // 5720 booked, 5680 actual
  assert.equal(r[2].lots[0].lotId, 1);
  assert.match(r[4].note, /545/);
});

test('ISMC 227 entered as its own lot; lots of another invoice never match', () => {
  const r = invoiceVsEntered(INV, [lot(3, 'ISMC75X40', 5920, 318, 'OTHER'), lot(4, 'ISMC75X40', 5920, 227, 'NONE')], 100);
  assert.equal(r[4].status, 'ENTERED');
  assert.equal(r[4].lots[0].lotId, 4);
  const o = invoiceVsEntered(INV, [lot(3, 'ISMC75X40', 5920, 545, 'OTHER')], 100);
  assert.equal(o[4].status, 'MISSING');
});

test('GRN lots are taken before lots of other receipts; outside the length window = not the line', () => {
  const r = invoiceVsEntered(INV, [lot(5, 'FL50X8', 5550, 27, 'NONE'), lot(1, 'FL50X8', 5560, 27)], 100);
  assert.equal(r[2].lots[0].lotId, 1);
  const far = invoiceVsEntered(INV, [lot(1, 'FL50X8', 5300, 27)], 100);
  assert.equal(far[2].status, 'MISSING');
});

test('75x6: a lot of the section = entered even without invoice pcs', () => {
  const r = invoiceVsEntered(INV, [lot(9, 'FL75X6', 6100, 196)], 100);
  assert.equal(r[3].status, 'ENTERED');
});

test('Flat 75x6 × 6100: 4 cuts of 1450 with kerf 3, remnant 288 mm; 5 × 1150 fits (Puja\'s 350 before kerf)', () => {
  assert.deepEqual(cutsPerBar(6100, 1450, 3, 0), { cuts: 4, remnantMm: 288 });
  assert.deepEqual(cutsPerBar(6100, 1150, 3, 0), { cuts: 5, remnantMm: 335 });
  assert.equal(cutsPerBar(6100, 1450, 3, 0).cuts * 1450 > 6100 - 1450, true); // 5 × 1450 = 7250 > 6100
  assert.deepEqual(cutsPerBar(1000, 1000, 3, 0), { cuts: 1, remnantMm: 0 });
});

test('PO revision spread over the lines of a length; cancelled lengths = 0', () => {
  const lines = [
    { id: 1, lengthMm: 5500, bars: 10 },
    { id: 2, lengthMm: 5500, bars: 10 },
    { id: 3, lengthMm: 5700, bars: 40 },
    { id: 4, lengthMm: 6000, bars: 34 },
    { id: 5, lengthMm: 5800, bars: 3 },
  ];
  const rev = { 5500: 15, 5700: 31, 5900: 5 };
  assert.deepEqual(applyRevision(lines, rev).map((x) => [x.id, x.orderedBars]), [[1, 10], [2, 5], [3, 31], [4, 0], [5, 0]]);
  assert.deepEqual(revisionWithoutLine(lines, rev), [5900]);
});

test('receipt bars spread over open PO lines; the rest is over-supply on the last line', () => {
  assert.deepEqual(spreadBars(106, [{ id: 7, open: 75 }]), [{ id: 7, nos: 106, over: 31 }]);
  assert.deepEqual(spreadBars(50, [{ id: 1, open: 15 }, { id: 2, open: 31 }, { id: 3, open: 5 }]), [{ id: 1, nos: 15, over: 0 }, { id: 2, nos: 31, over: 0 }, { id: 3, nos: 4, over: 0 }]);
});

test('PO balance in kg after a 6100 delivery', () => {
  const b = poBalance({ revised: [{ lengthMm: 5500, bars: 15 }, { lengthMm: 5700, bars: 31 }, { lengthMm: 5900, bars: 5 }], kgPerM: 3.5325, receivedBefore: [], delivery: { lengthMm: 6100, bars: 197 }, deliveryKg: null });
  assert.equal(b.orderedBars, 51);
  assert.equal(b.verdict, 'EXCEEDS PO');
  assert.ok(b.dueKg < 0);
});

test('bars per order and shares over lots', () => {
  const by = barsByOrder([{ bars: 20, tags: [{ orderId: 9, lengthMm: 1450 }, { orderId: 9, lengthMm: 1450 }] }, { bars: 3, tags: [{ orderId: 12, lengthMm: 2920 }, { orderId: 9, lengthMm: 1450 }] }], 4);
  assert.deepEqual(by, [{ orderId: 9, bars: 20 }, { orderId: 12, bars: 3 }, { orderId: null, bars: 4 }]);
  const s = sharesOverLots([{ lotId: 1, nos: 15 }, { lotId: 2, nos: 12 }], by);
  assert.deepEqual(s.get(1), [{ orderId: 9, bars: 15 }]);
  assert.deepEqual(s.get(2), [{ orderId: 9, bars: 5 }, { orderId: 12, bars: 3 }, { orderId: null, bars: 4 }]);
});
