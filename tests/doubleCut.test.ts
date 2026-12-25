import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entryBelongsOn, fitPattern, takeExcess } from '../src/lib/planning/doubleCut';

test('excess comes off the draft lines only, never below what is cut on the line', () => {
  const l = (id: number, mark: string, planned: number, made = 0, draft = true) => ({ id, mark, planned, made, draft });
  const r = takeExcess([l(1, 'A', 80), l(2, 'B', 88), l(3, 'C', 18), l(4, 'C', 46), l(5, 'D', 108, 108), l(6, 'E', 10, 0, false), l(7, 'F', 5)], new Map([['A', 80], ['B', 52], ['C', 64], ['D', 108], ['E', 10]]), new Map([['A', 80], ['B', 88], ['C', 64], ['D', 108], ['E', 10], ['F', null]]));
  assert.deepEqual([...r.entries()], [[1, 80], [2, 52], [3, 18], [4, 46]]);
});

test('Lanarsy 5240 card: 67 of 409 left, 23 bars, the uncovered 1940 goes back', () => {
  const p = [{ bars: 19, cuts: [1737, 1737, 1737] }, { bars: 3, cuts: [1744, 1744, 1744] }, { bars: 1, cuts: [1940, 1737] }];
  const r = fitPattern(p, [{ id: 1, len: 1737, pcs: 58 }, { id: 2, len: 1744, pcs: 9 }, { id: 3, len: 1940, pcs: 72 }]);
  assert.equal(r.bars, 23);
  assert.deepEqual([...r.short.entries()], [[3, 71]]);
  const q = fitPattern([{ bars: 98, cuts: [2248, 2248] }], [{ id: 1, len: 2248, pcs: 36 }]);
  assert.deepEqual([q.bars, q.short.size], [18, 0]);
});

test('entry on an old card whose balance moved is sent to the open card', () => {
  assert.equal(entryBelongsOn({ status: 'CLOSED', planned: 80, made: 0 }, 80, [{ cardNo: 'PC-261223-001', balance: 80 }]), 'PC-261223-001');
  assert.equal(entryBelongsOn({ status: 'OPEN', planned: 80, made: 0 }, 80, [{ cardNo: 'X', balance: 5 }]), null);
  assert.equal(entryBelongsOn({ status: 'OPEN', planned: 80, made: 80 }, 5, []), null);
  assert.equal(entryBelongsOn({ status: 'OPEN', planned: 80, made: 80 }, -5, [{ cardNo: 'X', balance: 5 }]), null);
});
