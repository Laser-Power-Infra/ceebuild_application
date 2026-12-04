import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvedSlabs, dayBefore, pickupPct, slabFor, slabsToEnd, zincCalc, zincSentCheck, zincWithGalvaniser, type ZincSlab } from '../src/lib/stores/zincNorm';

const S = (o: Partial<ZincSlab>): ZincSlab => ({ id: 1, partyId: 7, party: 'Sinha', thkFromMm: 0, thkToMm: 5, zincPct: 5, minCoatingUm: 70, effectiveFrom: '2026-01-01', effectiveTo: null, note: null, status: 'APPROVED', approvedBy: 'Puja', approvedAt: null, ...o });

test('only approved slabs of the galvaniser in force on the date apply', () => {
  const slabs = [S({ id: 1 }), S({ id: 2, status: 'PENDING', zincPct: 9 }), S({ id: 3, partyId: 8 }), S({ id: 4, effectiveTo: '2026-06-30' })];
  assert.deepEqual(approvedSlabs(slabs, 7, '2026-12-04').map((s) => s.id), [1]);
  assert.deepEqual(approvedSlabs(slabs, null, '2026-12-04'), []);
});

test('slab by thickness and the zinc calculation line by line', () => {
  const slabs = [S({ id: 1, thkFromMm: 0, thkToMm: 5, zincPct: 6 }), S({ id: 2, thkFromMm: 5, thkToMm: null, zincPct: 4 })];
  assert.equal(slabFor(3, slabs)?.id, 1);
  assert.equal(slabFor(6, slabs)?.id, 2);
  const c = zincCalc([{ size: 'ISA 50x50x5', markNo: 'A1', pieces: 10, weightKg: 100 }, { size: 'Flat 25x3', pieces: 5, weightKg: 50 }, { size: 'ISMC 100', pieces: 2, weightKg: 20 }], slabs, 'Sinha');
  assert.deepEqual(c.lines.map((l) => l.zincKg), [4, 3, null]);
  assert.equal(c.zincKg, 7);
  assert.equal(c.unknownKg, 20);
  assert.match(zincCalc([], [], 'Sinha').warning ?? '', /not approved for Sinha/);
});

test('approval ends the previous approved slab of the same range the day before', () => {
  const old = S({ id: 1, effectiveFrom: '2026-01-01' });
  const nu = S({ id: 2, effectiveFrom: '2026-12-10', status: 'APPROVED' });
  assert.equal(dayBefore('2026-12-01'), '2026-11-30');
  assert.deepEqual(slabsToEnd([old, nu, S({ id: 3, thkFromMm: 5, thkToMm: null })], nu), [{ id: 1, effectiveTo: '2026-12-09' }]);
});

test('zinc sent vs required, balance with the galvaniser, pick-up', () => {
  assert.deepEqual(zincSentCheck(95, 100, 2), { diffKg: -5, diffPct: -5, kind: 'SHORT', flag: true });
  assert.equal(zincSentCheck(101, 100, 2).flag, false);
  assert.deepEqual(zincWithGalvaniser({ zincIssuedKg: 120, zincRequiredKg: 100 }), { lyingKg: 20, dueKg: 0 });
  assert.equal(pickupPct(100, 106), 6);
});
