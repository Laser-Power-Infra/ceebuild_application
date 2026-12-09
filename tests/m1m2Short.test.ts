import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barFit, openShort, parseM1M2Input, piecesPerBar, splitByOpen } from '../src/lib/orders/m1m2Short';
import { markStages, offCardStageInput } from '../src/lib/planning/prodStages';

test('Flat 75x6 6000 mm: 4 × 1450 + kerf fits, 5 do not', () => {
  const f = barFit(6000, 1450, 4, 3);
  assert.equal(f.fits, true);
  assert.equal(f.usedMm, 5812);
  assert.equal(f.leftMm, 188);
  assert.equal(barFit(6000, 1450, 5, 3).fits, false);
  assert.equal(piecesPerBar(6000, 1450, 3), 4);
  assert.equal(piecesPerBar(6000, 1450, 0), 4);
  assert.equal(piecesPerBar(5000, 1450, 3), 3);
  assert.equal(piecesPerBar(0, 1450, 3), 0);
});

test('short supply less pieces already cut, never below 0', () => {
  assert.equal(openShort(225, 20), 205);
  assert.equal(openShort(90, 8), 82);
  assert.equal(openShort(10, 12), 0);
});

test('card pieces split over M1 / M2 in proportion to the open qty, capped by open', () => {
  assert.deepEqual(splitByOpen(28, [{ mark: 'M1', open: 205 }, { mark: 'M2', open: 82 }]), [{ mark: 'M1', pcs: 20 }, { mark: 'M2', pcs: 8 }]);
  assert.deepEqual(splitByOpen(28, [{ mark: 'M1', open: 3 }, { mark: 'M2', open: 4 }]), [{ mark: 'M1', pcs: 3 }, { mark: 'M2', pcs: 4 }]);
  assert.deepEqual(splitByOpen(28, [{ mark: 'M1', open: 0 }, { mark: 'M2', open: 0 }]), [{ mark: 'M1', pcs: 0 }, { mark: 'M2', pcs: 0 }]);
  const s = splitByOpen(7, [{ mark: 'M1', open: 1 }, { mark: 'M2', open: 100 }]);
  assert.equal(s[0].pcs + s[1].pcs, 7);
  assert.ok(s[0].pcs <= 1);
});

test('job input: values read, nothing guessed', () => {
  const i = parseM1M2Input('date=2026-12-08; M1=20; m2 = 8; shift=b; operator=Raju; labour=in-house; M1short=225', ['M1', 'M2'], '2026-12-09');
  assert.equal(i.date, '2026-12-08');
  assert.deepEqual(i.pcs, { M1: 20, M2: 8 });
  assert.deepEqual(i.short, { M1: 225 });
  assert.equal(i.shift, 'B');
  assert.equal(i.labourBy, 'INHOUSE');
  assert.deepEqual(i.errors, []);
  assert.deepEqual(parseM1M2Input('', ['M1', 'M2']).errors, []);
  assert.ok(parseM1M2Input('M1=20', ['M1', 'M2']).errors.some((e) => e.includes('cutting date')));
  assert.ok(parseM1M2Input('date=2026-12-31; M1=1', ['M1', 'M2'], '2026-12-09').errors.some((e) => e.includes('future')));
  assert.ok(parseM1M2Input('M1=2.5; X=1', ['M1', 'M2']).errors.length >= 2);
});

test('manual entry mapped to the BOM counts at the route cutting stage (galvanising OUT list)', () => {
  const off = offCardStageInput(['SHEARING'], { CROPPING: 20 });
  assert.deepEqual(off.made, { SHEARING: 20 });
  const st = markStages(500, 4.0, [{ route: ['SHEARING'], made: { SHEARING: 0 } }, off]);
  assert.equal(st[st.length - 1].doneNos, 20);
  // M2 with holes: cut pieces are not ready at the last stage (punching) yet.
  const off2 = offCardStageInput(['SHEARING', 'PUNCHING'], { CROPPING: 8, BENDING: 3 });
  assert.deepEqual(off2.made, { SHEARING: 8 });
  const st2 = markStages(200, null, [{ route: ['SHEARING', 'PUNCHING'], made: {} }, off2]);
  assert.equal(st2[st2.length - 1].doneNos, 0);
});
