import test from 'node:test';
import assert from 'node:assert/strict';
import { finishedPieces, waitingOffCard } from '../src/lib/planning/prodStages';

// WO-29 (16-12-2026): groups cut, hole, notch, mark.
test('card pieces marked on their card never use up the old-stock pieces (B2: 131 cut, 92 of them on a card and marked)', () => {
  assert.deepEqual(waitingOffCard([131, 0, 0, 92], [92, 0, 0, 92], 0, 3), { cut: 39, doneHere: 0, waiting: 39 });
});
test('B3: 66 cut, 27 on a card and marked – 39 wait, not 12', () => {
  assert.equal(waitingOffCard([66, 0, 0, 27], [27, 0, 0, 27], 0, 3).waiting, 39);
});
test('old-stock pieces reach marking only after their own punching', () => {
  assert.equal(waitingOffCard([66, 17, 0, 17], [17, 17, 0, 17], 1, 3).waiting, 0);
  assert.equal(waitingOffCard([66, 47, 0, 17], [17, 17, 0, 17], 1, 3).waiting, 30);
});

test('galvanising OUT: M1 finished on its card (no welding) is ready although an older draft card has welding', () => {
  const old = { route: ['SHEARING', 'NUMBERING', 'WELDING'], made: {} };
  const own = { route: ['SHEARING', 'PUNCHING', 'NUMBERING'], made: { SHEARING: 165, PUNCHING: 165, NUMBERING: 165 } };
  assert.equal(finishedPieces([old, own]), 165);
  // An edited route with welding decides: not finished before the welding.
  assert.equal(finishedPieces([old, own], ['SHEARING', 'NUMBERING', 'WELDING']), 0);
  // Never more than cut; cutting-only marks count their cut pieces.
  assert.equal(finishedPieces([{ route: ['SHEARING'], made: { CROPPING: 5 } }]), 5);
  assert.equal(finishedPieces([{ route: ['SHEARING', 'WELDING'], made: { SHEARING: 30, WELDING: 30 } }, { route: ['SHEARING'], made: {} }]), 30);
});
