import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barsKg, cardNo, checkEntry, checkUnplanned, defaultMachine, idleGapMinutes, planBars, routeFromRegister, sortOpen, type OpenLine } from '../src/lib/planning/dailyPlan';

const L = (o: Partial<OpenLine>): OpenLine => ({ key: 'k', orderId: 1, poNumber: 'PO1', markNo: 'M1', lengthMm: 1000, open: 10, reservedRank: 2, priority: null, deliveryDue: null, planDate: null, partCode: null, ...o });
const S = { kerfMm: 0, endAllowanceMm: 0 };

test('priority order: reserved bars first, then priority level, delivery date, oldest planning date', () => {
  const lines = [
    L({ key: 'late', deliveryDue: '2027-03-01' }),
    L({ key: 'early', deliveryDue: '2027-01-01' }),
    L({ key: 'prio', priority: 1, deliveryDue: '2027-06-01' }),
    L({ key: 'newbar', reservedRank: 1, deliveryDue: '2028-01-01' }),
    L({ key: 'oldstock', reservedRank: 0, deliveryDue: '2028-01-01' }),
    L({ key: 'oldplan', deliveryDue: '2027-03-01', planDate: '2026-10-01' }),
    L({ key: 'newplan', deliveryDue: '2027-03-01', planDate: '2026-11-01' }),
  ];
  assert.deepEqual(sortOpen(lines).map((l) => l.key), ['oldstock', 'newbar', 'prio', 'early', 'oldplan', 'newplan', 'late']);
});

test('8.1 Flat 50x6, 6000 mm x 10 bars: first-fit decreasing from the top of the list, repeated pattern, scrap %', () => {
  const r = planBars(6000, 10, [L({ key: 'a', lengthMm: 1940, open: 12, deliveryDue: '2027-01-01' }), L({ key: 'b', lengthMm: 1100, open: 100, deliveryDue: '2027-02-01' })], S);
  // 12 x 1940 (top of the list) + the rest of the bars with 1100 pieces.
  assert.equal(r.alloc.get('a'), 12);
  assert.equal(r.barsUsed, 10);
  const total = r.patterns.reduce((a, p) => a + p.bars, 0);
  assert.equal(total, 10);
  // Bars with 3 x 1940 = 5820 (scrap 180 = 3 %) are repeated, the left-over bars take 1100s.
  const p1940 = r.patterns.find((p) => p.cuts[0] === 1940)!;
  assert.deepEqual(p1940.cuts, [1940, 1940, 1940]);
  assert.equal(p1940.bars, 4);
  assert.equal(p1940.scrapPct, 3);
  assert.equal(r.alloc.get('b'), 6 * 5);
  // 4 bars at 180 mm + 6 bars of 5 x 1100 at 500 mm: (720 + 3000) / 60000 = 6.2 %.
  assert.equal(r.scrapPct, 6.2);
});

test('8.2 two orders, same section + length: the earlier delivery gets the pieces first', () => {
  const r = planBars(6000, 2, [L({ key: 'later', orderId: 2, lengthMm: 2000, open: 5, deliveryDue: '2027-03-01' }), L({ key: 'sooner', orderId: 1, lengthMm: 2000, open: 4, deliveryDue: '2027-01-01' })], S);
  assert.equal(r.pieces, 6);
  assert.equal(r.alloc.get('sooner'), 4);
  assert.equal(r.alloc.get('later'), 2);
});

test('reserved old stock lines are cut before an earlier delivery date; kerf and end trim respected', () => {
  const r = planBars(3000, 1, [L({ key: 'due', lengthMm: 1000, open: 5, deliveryDue: '2026-12-05' }), L({ key: 'stock', lengthMm: 1000, open: 2, reservedRank: 0, deliveryDue: '2027-12-01' })], { kerfMm: 3, endAllowanceMm: 10 });
  // 1000+3+1000+3+1000 + 10 > 3000: 2 pieces per bar.
  assert.equal(r.pieces, 2);
  assert.equal(r.alloc.get('stock'), 2);
  assert.equal(r.alloc.get('due'), undefined);
});

test('more bars than open work: idle bars, never pieces beyond the open balance; too long never planned', () => {
  const r = planBars(6000, 10, [L({ key: 'a', lengthMm: 3000, open: 3 })], S);
  assert.equal(r.pieces, 3);
  assert.equal(r.barsUsed, 2);
  assert.equal(r.barsIdle, 8);
  assert.equal(planBars(6000, 2, [L({ key: 'long', lengthMm: 6500, open: 3 })], S).pieces, 0);
});

test('kg = bars x length x kg/m; default machine; register route', () => {
  assert.equal(barsKg(10, 6000, 2.355), 141.3);
  assert.equal(barsKg(10, 6000, null), null);
  const ms = [{ id: 1, code: 'PP4', operation: 'PUNCHING' }, { id: 2, code: 'PP5', operation: 'PUNCHING' }];
  assert.equal(defaultMachine('PUNCHING', ms)?.code, 'PP4');
  assert.equal(defaultMachine('BENDING', ms), null);
  assert.deepEqual(routeFromRegister(['CUTTING', 'PUNCHING', 'MARKING', 'GALVANISING', 'SEGREGATION']), ['PUNCHING', 'NUMBERING']);
});

test('8.4 entries: over-production flagged, more than previous operation warned, corrections need a remark', () => {
  const ok = checkEntry({ planned: 100, madeBefore: 0, qty: 40, remark: '', prevOpMade: null, isLastOp: false, lastOpMadeAfter: 0 });
  assert.deepEqual(ok, { madeAfter: 40, excess: 0, booked: 40, warnings: [], lineClosed: false });
  const over = checkEntry({ planned: 100, madeBefore: 90, qty: 22, remark: '', prevOpMade: 120, isLastOp: true });
  assert.equal(over.excess, 12);
  assert.equal(over.booked, 10);
  assert.equal(over.lineClosed, true);
  assert.match(over.warnings[0], /More than planned/);
  const ahead = checkEntry({ planned: 100, madeBefore: 0, qty: 50, remark: '', prevOpMade: 30, prevOpLabel: 'Cropping', isLastOp: true });
  assert.match(ahead.warnings[0], /only 30 done on the previous operation \(Cropping\)/);
  assert.throws(() => checkEntry({ planned: 10, madeBefore: 5, qty: -2, remark: '', prevOpMade: null, isLastOp: true }), /needs a remark/);
  const corr = checkEntry({ planned: 100, madeBefore: 112, qty: -17, remark: 'miscount', prevOpMade: null, isLastOp: true });
  assert.deepEqual([corr.madeAfter, corr.booked, corr.excess, corr.lineClosed], [95, -5, 0, false]);
  assert.throws(() => checkEntry({ planned: 10, madeBefore: 2, qty: -3, remark: 'x', prevOpMade: null, isLastOp: true }), /more than made/);
});

test('no card: only "Other (not planned)" with a mandatory remark; idle gaps; card no', () => {
  assert.match(checkUnplanned('', 5)!, /remark is mandatory/);
  assert.match(checkUnplanned('trial piece', 0)!, /whole number/);
  assert.equal(checkUnplanned('trial piece for jig', 5), null);
  assert.equal(idleGapMinutes(['2026-12-01T10:00:00Z', '2026-12-01T09:00:00Z', '2026-12-01T10:20:00Z']), 60);
  assert.equal(cardNo('2026-12-01', 7), 'PC-261201-007');
});
