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
