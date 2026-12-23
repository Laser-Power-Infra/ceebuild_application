import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faceOutline, notchOf, notchText, slotLengthMm, steelLeftMm, withNotchSize } from '../src/lib/drawingmap/notchShape';
import { L50_PATTERNS, l50Features } from '../src/lib/drawingmap/lanarsyL50Holes';
import { partFeaturesOf } from '../src/lib/fabdrawing/memberPart';
import { partChecks } from '../src/lib/fabdrawing/featureBasis';
import { shopOpsToFeatures } from '../src/lib/drawingCapture/featuresFromCapture';
import { normaliseShopOps } from '../src/lib/drawingCapture/capture';
import { parseFeature } from '../src/lib/fabdrawing/geometry';
import { parseNotchSize } from '../src/lib/production/stageScrap';

const lanarsy = (kind: 'B2344' | 'B2296') => partFeaturesOf(l50Features('M', { drawingNo: 'EPC-PD-2023-HT-014', code: 'R08', kind, pattern: L50_PATTERNS[kind] }));

test('Lanarsy R08: corner cut 16 along x 28 deep at both ends, inside the part', () => {
  const cuts = lanarsy('B2344').filter((f) => f.kind === 'NOTCH').map((f) => notchOf(f, 2344));
  assert.deepEqual(cuts.map((n) => [n.shape, n.alongMm, n.deepMm, n.dirKnown, n.at, n.fromMm, n.toMm]), [
    ['CORNER_CUT', 16, 28, true, 'A', 0, 16],
    ['CORNER_CUT', 16, 28, true, 'B', 2328, 2344],
  ]);
  assert.deepEqual(faceOutline(2344, 50, cuts), [[0, 0], [2344, 0], [2344, 22], [2328, 50], [16, 50], [0, 22]]);
});

test('Lanarsy 907: direction not stated on the record = to confirm', () => {
  const n = notchOf(lanarsy('B2296').filter((f) => f.kind === 'NOTCH')[1], 2296);
  assert.deepEqual([n.alongMm, n.deepMm, n.dirKnown], [17, 33, false]);
  assert.match(notchText(n), /DIRECTION TO CONFIRM/);
});

test('nothing is filled in: no size, no shape, no slot length', () => {
  const n = notchOf({ positionMm: 100, sizeMm: null, lengthMm: null, note: null }, 1000);
  assert.deepEqual([n.shape, n.alongMm, n.deepMm, n.fromMm], [null, null, null, null]);
  assert.match(notchText(n), /SIZE TO CONFIRM, SHAPE TO CONFIRM/);
  assert.deepEqual(faceOutline(1000, 50, [n]), [[0, 0], [1000, 0], [1000, 50], [0, 50]]);
  assert.equal(slotLengthMm({ sizeMm: 18, lengthMm: null, note: null }), null);
  assert.equal(slotLengthMm({ sizeMm: 18, lengthMm: null, note: '18x60 slot' }), 60);
});

test('V and square outlines', () => {
  const v = notchOf({ positionMm: 450, note: 'V notch · 80 along x 40 deep' }, 900);
  assert.deepEqual(faceOutline(900, 75, [v]), [[0, 0], [900, 0], [900, 75], [490, 75], [450, 35], [410, 75], [0, 75]]);
  const q = notchOf({ positionMm: 0, note: 'square notch, heel · 40 along x 30 deep' }, 900);
  assert.deepEqual(faceOutline(900, 75, [q]), [[0, 30], [40, 30], [40, 0], [900, 0], [900, 75], [0, 75]]);
});

test('clash check: R08 is clear, a notch into a hole fails, a missing gauge is said', () => {
  const rule = (x: object) => partChecks({ mark: 'M', section: 'L50X50X6', lengthMm: 2344, ...x }, null).find((c) => c.rule === 'Notch clear of holes');
  const ok = rule({ features: lanarsy('B2344') })!;
  assert.equal(ok.ok, true);
  assert.match(ok.detail, /least steel 10\.\d mm/);
  const cut = { kind: 'NOTCH' as const, positionMm: 0, note: 'square notch · 40 along x 25 deep' };
  assert.match(rule({ features: [cut], holes: [{ diaMm: 18, positionMm: 30, gaugeMm: 28 }] })!.detail, /end A cuts into Ø18 @ 30/);
  const open = rule({ features: [cut], holes: [{ diaMm: 18, positionMm: 300 }] })!;
  assert.deepEqual([open.ok, /hole gauge missing/.test(open.detail)], [false, true]);
  assert.equal(rule({ features: [cut], holes: [] }), undefined);
  const n = notchOf({ positionMm: 0, sizeMm: 10, lengthMm: 40, note: 'square notch' }, 1000);
  assert.ok(steelLeftMm(n, 50, 1000, { positionMm: 20, gaugeMm: 20, diaMm: 18 })! < 11.01);
});

test('AI read and the entry form keep both notch sizes and the slot length', () => {
  const [nt, sl] = shopOpsToFeatures(normaliseShopOps([{ kind: 'NOTCH', sizeMm: 28, lengthMm: 16, positionMm: 0, note: 'corner cut, toe' }, { kind: 'SLOT', sizeMm: 18, lengthMm: 60, positionMm: 300 }]));
  const n = notchOf({ positionMm: 0, sizeMm: nt.diaMm, lengthMm: nt.weldLength, note: nt.note }, 1000);
  assert.deepEqual([n.shape, n.alongMm, n.deepMm, n.dirKnown], ['CORNER_CUT', 16, 28, true]);
  assert.equal(sl.weldLength, 60);
  assert.ok(parseNotchSize(nt.note)); // scrap kg still reads the size
  const r = parseFeature({ markNo: 'M', kind: 'NOTCH', positions: '0', diaMm: 30, weldLength: 20, note: withNotchSize('corner cut', 16, 28) }, 1000);
  assert.ok('feature' in r && r.feature.note!.includes('20 along x 30 deep') && !r.feature.note!.includes('16 along'));
});
