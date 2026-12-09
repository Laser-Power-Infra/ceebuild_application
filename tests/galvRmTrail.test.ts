import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lotIdsInText, lotKgPerM, sameSectionKey, trailMark, trailTotal, type TrailMarkInput } from '../src/lib/registers/galvRmTrail';

const mark = (m: Partial<TrailMarkInput>): TrailMarkInput => ({ orderId: 1, poNumber: 'OZ26826-003', markNo: 'M1', pieces: 20, lengthMm: 1450, stdKgPerM: 3.533, stdUnitKg: null, lots: [], ...m });

test('actual kg/m of a received lot = weight ÷ (bars × measured length)', () => {
  assert.equal(lotKgPerM({ wtKg: 2155, bars: 100, measuredLengthMm: 6100 }), 3.533);
  assert.equal(lotKgPerM({ wtKg: null, bars: 100, measuredLengthMm: 6100 }), null);
  assert.equal(lotKgPerM({ wtKg: 100, bars: 0, measuredLengthMm: 6100 }), null);
});

test('RM trail: piece length × that lot’s kg/m × pieces, sources named', () => {
  const t = trailMark(mark({ lots: [{ lotId: 9, label: 'AIL/P/26-27/1340', wtKg: 2196, bars: 100, measuredLengthMm: 6100, share: 1 }] }));
  assert.equal(t.basis, 'RM_TRAIL');
  assert.equal(t.kgPerM, 3.6);
  assert.equal(t.kg, 104.4);
  assert.equal(t.stdKg, 102.457);
  assert.match(t.sources, /lot #9/);
});

test('several lots weighted by their share', () => {
  const t = trailMark(mark({ pieces: 10, lengthMm: 1000, lots: [{ lotId: 1, label: 'A', wtKg: 600, bars: 100, measuredLengthMm: 6000, share: 3 }, { lotId: 2, label: 'B', wtKg: 1200, bars: 100, measuredLengthMm: 6000, share: 1 }] }));
  assert.equal(t.kgPerM, 1.25);
  assert.equal(t.kg, 12.5);
});

test('no trail / no lot weight = std kg/m, marked; no std either = no weight', () => {
  const s = trailMark(mark({}));
  assert.equal(s.basis, 'STD');
  assert.equal(s.kg, 102.457);
  assert.match(s.sources, /std \(no RM trail\)/);
  assert.equal(trailMark(mark({ lots: [{ lotId: 1, label: 'A', wtKg: null, bars: 10, measuredLengthMm: 6000, share: 1 }] })).sources, 'std (RM lot without weight)');
  const u = trailMark(mark({ lengthMm: null, stdKgPerM: null, stdUnitKg: 2.5 }));
  assert.equal(u.kg, 50);
  const n = trailMark(mark({ lengthMm: null, stdKgPerM: null }));
  assert.equal(n.basis, 'NONE');
  assert.equal(n.kg, null);
});

test('total: null when a mark has no weight; trail and std parts', () => {
  const t = trailTotal([mark({ lots: [{ lotId: 9, label: 'X', wtKg: 2196, bars: 100, measuredLengthMm: 6100, share: 1 }] }), mark({ markNo: 'M2', pieces: 8 })]);
  assert.equal(t.trailKg, 104.4);
  assert.equal(t.stdOnlyKg, 40.983);
  assert.equal(t.kg, 145.383);
  assert.equal(trailTotal([mark({ lengthMm: null, stdKgPerM: null })]).kg, null);
});

test('lot ids from an entry remark; section keys', () => {
  assert.deepEqual(lotIdsInText('Material: Aanchal 1340 Flat 75x6 × 6100 lot #412 | Aanchal … lot #415 20 pcs'), [412, 415]);
  assert.deepEqual(lotIdsInText('store row #27'), []);
  assert.equal(sameSectionKey('FL 75X6', 'fl75x6'), true);
  assert.equal(sameSectionKey('FL75X6', 'FL75X8'), false);
});
