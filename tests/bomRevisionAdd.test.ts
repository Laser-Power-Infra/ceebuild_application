import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addedPieceValues, bomDiff, kgPerSet, orderSets, standardKgm, typedWeightFlag } from '../src/lib/bom/revisionAdd';
import { sectionKey } from '../src/lib/bom/parse';

test('hinge parts: standard weights from the formula, never typed', () => {
  assert.equal(sectionKey('MS RD 20'), 'RB20');
  assert.equal(sectionKey('Flat 50x6'), 'FLAT50X6');
  const rd = standardKgm('RB20', null);
  assert.equal(rd.kgPerM, 2.468);
  assert.equal(addedPieceValues({ lengthMm: 90, qtyPerSet: 2 }, 1, rd.kgPerM).unitWtKg, 0.222);
  const fl = standardKgm('FLAT50X6', 2.4);
  assert.equal(fl.kgPerM, 2.355); // formula wins over a master value
  assert.equal(fl.masterDiffPct, 1.91);
  assert.equal(addedPieceValues({ lengthMm: 50, qtyPerSet: 2 }, 1, fl.kgPerM).unitWtKg, 0.118);
  assert.equal(addedPieceValues({ lengthMm: 300, qtyPerSet: 2 }, 1, fl.kgPerM).unitWtKg, 0.707);
  // Channel: section master only.
  assert.deepEqual(standardKgm('ISMC75X40', 7.14).kgPerM, 7.14);
  assert.equal(standardKgm('ISMC75X40', null).kgPerM, null);
});

test('added piece quantities follow the order sets', () => {
  const v = addedPieceValues({ lengthMm: 300, qtyPerSet: 2 }, 33, 2.355);
  assert.deepEqual(v, { qtyPerSet: 2, sets: 33, totalQty: 66, kgPerM: 2.355, unitWtKg: 0.707, totalWtKg: 46.662 });
  assert.equal(addedPieceValues({ lengthMm: 50, qtyPerSet: 2 }, 100, 2.355).totalQty, 200);
});

test('typed kg / pc is only flagged', () => {
  assert.match(typedWeightFlag(0.153, 0.118, 2) ?? '', /typed 0\.153 ≠ standard 0\.118/);
  assert.equal(typedWeightFlag(0.222, 0.222, 2), null);
  assert.equal(typedWeightFlag(0.708, 0.707, 2), null);
  assert.match(typedWeightFlag(0.708, 0.707, null) ?? '', /≠/); // no tolerance in the master: exact
  assert.equal(typedWeightFlag(null, 0.1, 2), null);
});

test('BOM diff Rev 2 -> Rev 3 and set weight', () => {
  const rev2 = [
    { mark: 'A1', section: 'ISA 50x50x6', lengthMm: 1800, qtyPerSet: 2 },
    { mark: 'M1', section: 'Flat 75x6', lengthMm: 1450, qtyPerSet: 4 },
  ];
  const d = bomDiff(rev2, [...rev2, { mark: 'K1', section: 'Flat 50x6', lengthMm: 300, qtyPerSet: 2 }]);
  assert.equal(d.unchanged, 2);
  assert.deepEqual(d.added.map((a) => a.mark), ['K1']);
  assert.equal(d.removed.length, 0);
  assert.equal(d.changed.length, 0);
  const c = bomDiff(rev2, [{ ...rev2[0], qtyPerSet: 3 }]);
  assert.equal(c.changed.length, 1);
  assert.equal(c.removed.length, 1);
  assert.equal(kgPerSet([{ totalWtKg: 1000, sets: 100 }, { totalWtKg: 66, sets: 33 }, { totalWtKg: null, sets: 5 }]), 12);
  assert.equal(orderSets([{ sets: 100 }, { sets: 100 }, { sets: 33 }, { sets: null }]), 100);
  assert.equal(orderSets([]), null);
});
