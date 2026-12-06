import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bomFullyDispatched, dispatchDoneNote, dispatchedKg } from '../src/lib/orders/dispatchDone';

// Indent job: no new draft when the BOM is already fully dispatched (Puja 06-12-2026).
test('fully dispatched = highest of app / register / Tally kg covers the BOM within the tolerance', () => {
  assert.ok(bomFullyDispatched({ bomKg: 10000, appKg: 0, legacyKg: 9950, tallyKg: 0 }, 1));
  assert.ok(bomFullyDispatched({ bomKg: 10000, appKg: 2000, legacyKg: 0, tallyKg: 10100 }, 1));
  assert.ok(!bomFullyDispatched({ bomKg: 10000, appKg: 9800, legacyKg: 0, tallyKg: 0 }, 1));
  assert.ok(!bomFullyDispatched({ bomKg: 0, appKg: 5000, legacyKg: 0, tallyKg: 0 }, 1), 'no BOM weight = never');
  assert.equal(dispatchedKg({ bomKg: 1, appKg: 3, legacyKg: 7, tallyKg: 5 }), 7);
  assert.match(dispatchDoneNote({ bomKg: 10000, appKg: 0, legacyKg: 9950, tallyKg: 0 }), /BOM fully dispatched – no new indent: BOM 10000 kg, dispatched 9950 kg \(dispatch register 9950 kg\)/);
});
