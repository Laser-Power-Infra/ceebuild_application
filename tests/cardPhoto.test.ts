import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stageOp, cardDate } from '../src/modules/factory/server/cardPhoto.pure';

test('card photo: stage words and dates', () => {
  assert.equal(stageOp('Annealing'), 'ANNEALING');
  assert.equal(stageOp('ANIL'), 'ANNEALING');
  assert.equal(stageOp('bending'), 'BENDING');
  assert.equal(stageOp('Holes'), 'PUNCHING');
  assert.equal(stageOp('Cutting'), 'CUT');
  assert.equal(stageOp('xyz'), null);
  assert.equal(cardDate('24-12', '2026-12-26'), '2026-12-24');
  assert.equal(cardDate('28/12', '2026-12-26'), '2025-12-28');
  assert.equal(cardDate('', '2026-12-26'), '2026-12-26');
  assert.equal(cardDate('2026-12-30', '2026-12-26'), null);
});

test('cut report: WhatsApp list parsed', async () => {
  const { parseCutReport } = await import('../src/modules/factory/server/cardPhoto.pure');
  assert.deepEqual(parseCutReport('1- 1-FCV-1 : 1 NOS\n7- BLACK CLAMP BELT-1 NOS\n11- 013/R10-3 NOS\n13- 4P-23- 2 NOS\n25- 022/905-450 NOS\nFollowing Mark no\'s cutting completed...'), [
    { mark: '1-FCV-1', qty: 1 }, { mark: 'BLACK CLAMP BELT', qty: 1 }, { mark: '013/R10', qty: 3 }, { mark: '4P-23', qty: 2 }, { mark: '022/905', qty: 450 },
  ]);
});

test('cut report: one-line message with label and words after', async () => {
  const { parseCutReport } = await import('../src/modules/factory/server/cardPhoto.pure');
  assert.deepEqual(parseCutReport('Mark no -022/905-229 nos cutting done'), [{ mark: '022/905', qty: 229 }]);
});

import { balanceByOrderSection } from '../src/lib/factory/stagePlanPdf';
test('priority balance: order/section heaviest first', () => {
  const secs = [{ sectionKey: 'A', section: 'ISMC 75x40', barsLeft: 1, balancePcs: 3, bars: [{ barLengthMm: 6000, barType: 'New bar' as const, barsLeft: 1, balancePcs: 3, cards: [{ cardNo: 'C1', planNo: 'P', cardDate: '', approved: true, pattern: '', barsPlanned: 1, barsLeft: 1, balancePcs: 3, lines: [{ order: 'WO-2', markNo: 'M1', cutLengthMm: 1000, planned: 5, cut: 2, balance: 3 }, { order: 'WO-5', markNo: 'M2', cutLengthMm: 100, planned: 1, cut: 0, balance: 1 }] }] }] }];
  const r = balanceByOrderSection(secs, new Map([['A', 7.14]]));
  assert.equal(r[0].order, 'WO-2'); assert.equal(r[0].kg, 21); assert.equal(r[0].share, 100);
});
