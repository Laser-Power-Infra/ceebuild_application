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
