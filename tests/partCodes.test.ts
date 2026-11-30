import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateByDelivery,
  codeProgress,
  detachReason,
  gradeFromText,
  INCOMPLETE,
  nextPartCode,
  partGeometry,
  refId,
  suggestGroups,
  type GeomFeatureRow,
  type PartGeometryInput,
  type PartRef,
} from '../src/lib/planning/partCodes';

const f = (o: Partial<GeomFeatureRow>): GeomFeatureRow => ({
  kind: 'HOLE',
  positions: null,
  diaMm: null,
  offsetMm: null,
  face: null,
  count: null,
  bendAngle: null,
  bendRadius: null,
  weldType: null,
  weldSize: null,
  weldLength: null,
  weldPitch: null,
  note: null,
  ...o,
});
const base = (o: Partial<PartGeometryInput> = {}): PartGeometryInput => ({
  sectionKey: 'ISA50X50X6',
  grade: 'IS 2062 E250A',
  lengthMm: 1650,
  features: [f({ positions: '50, 475, 1600', diaMm: 18, offsetMm: 28, face: 'leg A', count: 3 }), f({ kind: 'NOTCH', positions: '0', note: '45 deg' })],
  ...o,
});
const ref = (orderId: number, markNo: string, g: PartGeometryInput): PartRef => ({ id: refId(orderId, markNo, g.lengthMm), orderId, markNo, lengthMm: g.lengthMm, geometry: partGeometry(g) });

test('identical geometry gives the same key; captured parts are complete', () => {
  const a = partGeometry(base());
  const b = partGeometry(base());
  assert.equal(a.complete, true, a.gaps.join(', '));
  assert.equal(a.key, b.key);
  // Spacing / order of the positions text does not matter.
  assert.equal(partGeometry(base({ features: [f({ positions: '1600,50,475', diaMm: 18, offsetMm: 28, face: 'Leg  a', count: 3 }), f({ kind: 'NOTCH', positions: '0', note: '45 deg' })] })).key, a.key);
});

test('any difference gives a different key', () => {
  const a = partGeometry(base()).key;
  // One hole 1 mm off
  assert.notEqual(partGeometry(base({ features: [f({ positions: '50, 476, 1600', diaMm: 18, offsetMm: 28, face: 'leg A', count: 3 }), f({ kind: 'NOTCH', positions: '0', note: '45 deg' })] })).key, a);
  // Other grade
  assert.notEqual(partGeometry(base({ grade: 'IS 2062 E350' })).key, a);
  // Other cut length
  assert.notEqual(partGeometry(base({ lengthMm: 1651 })).key, a);
  // Other section
  assert.notEqual(partGeometry(base({ sectionKey: 'ISA50X50X5' })).key, a);
  // Hole dia, edge distance
  assert.notEqual(partGeometry(base({ features: [f({ positions: '50, 475, 1600', diaMm: 17.5, offsetMm: 28, face: 'leg A', count: 3 }), f({ kind: 'NOTCH', positions: '0', note: '45 deg' })] })).key, a);
  assert.notEqual(partGeometry(base({ features: [f({ positions: '50, 475, 1600', diaMm: 18, offsetMm: 30, face: 'leg A', count: 3 }), f({ kind: 'NOTCH', positions: '0', note: '45 deg' })] })).key, a);
  // A bend added
  const bent = base();
  bent.features = [...bent.features!, f({ kind: 'BEND', positions: '825', bendAngle: 90 })];
  assert.equal(partGeometry(bent).complete, true);
  assert.notEqual(partGeometry(bent).key, a);
  // Weld prep added
  const welded = base();
  welded.features = [...welded.features!, f({ kind: 'WELD', weldType: 'FILLET', weldSize: 6, weldLength: 50, positions: '0' })];
  assert.notEqual(partGeometry(welded).key, a);
  // Without the notch (end cut)
  assert.notEqual(partGeometry(base({ features: [f({ positions: '50, 475, 1600', diaMm: 18, offsetMm: 28, face: 'leg A', count: 3 })] })).key, a);
});

test('a part turned end for end is the same part', () => {
  const a = partGeometry(base({ features: [f({ positions: '50, 475', diaMm: 18, offsetMm: 28, count: 2 })] }));
  const b = partGeometry(base({ features: [f({ positions: '1175, 1600', diaMm: 18, offsetMm: 28, count: 2 })] }));
  assert.equal(a.key, b.key);
  // Finish / stamping is not geometry: a marking row does not change the key.
  const c = partGeometry(base({ features: [f({ positions: '50, 475', diaMm: 18, offsetMm: 28, count: 2 }), f({ kind: 'MARKING' })] }));
  assert.equal(c.key, a.key);
});

test('marks without captured features are incomplete and never suggested', () => {
  const g = partGeometry(base({ features: null }));
  assert.equal(g.complete, false);
  assert.ok(g.gaps.includes(INCOMPLETE));
  // Hole without positions / edge distance: incomplete too
  const h = partGeometry(base({ features: [f({ diaMm: 18, count: 3 })] }));
  assert.equal(h.complete, false);
  assert.ok(h.gaps.some((x) => /positions missing/.test(x)));
  assert.ok(h.gaps.some((x) => /edge distance/.test(x)));
  assert.equal(partGeometry(base({ grade: null })).complete, false);
  // Cut only ("no other operation") is complete
  assert.equal(partGeometry(base({ features: [f({ kind: 'NONE' })] })).complete, true);
  // To-confirm rows are not complete
  assert.equal(partGeometry(base({ features: [f({ positions: '50', diaMm: 18, offsetMm: 28, toConfirm: true })] })).complete, false);
});

test('suggestions: identical complete marks across orders grouped; incomplete held back', () => {
  const lanarsy = ref(2, 'SC-1', base());
  const upcl = ref(1, 'CL-12', base());
  const other = ref(1, 'CL-13', base({ lengthMm: 1200 }));
  const bare1 = ref(2, 'X-1', base({ lengthMm: 900, features: null }));
  const bare2 = ref(11, 'Y-7', base({ lengthMm: 900, features: null }));
  const r = suggestGroups([lanarsy, upcl, other, bare1, bare2, lanarsy]);
  assert.equal(r.suggested.length, 1);
  assert.deepEqual(r.suggested[0].refs.map((x) => x.markNo).sort(), ['CL-12', 'SC-1']);
  assert.equal(r.suggested[0].orders, 2);
  assert.equal(r.heldBack.length, 1);
  assert.equal(r.heldBack[0].incomplete, 2);
  // Complete + incomplete with the same section / grade / length: held back, not suggested.
  const r2 = suggestGroups([lanarsy, ref(11, 'Z-1', base({ features: null }))]);
  assert.equal(r2.suggested.length, 0);
  assert.equal(r2.heldBack.length, 1);
  // A mark rejected from a code of this key before is not suggested again.
  const r3 = suggestGroups([lanarsy, upcl], (_k, id) => id === upcl.id);
  assert.equal(r3.suggested.length, 0);
});

test('codes, grade and revision detach', () => {
  assert.equal(nextPartCode([]), 'P-0001');
  assert.equal(nextPartCode(['P-0009', 'P-0230', 'X-9999']), 'P-0231');
  assert.equal(gradeFromText('Material IS 2062 E250A.'), 'IS 2062 E250A');
  assert.equal(gradeFromText('IS:2062 - E 350 BR'), 'IS 2062 E350BR');
  assert.equal(gradeFromText('Mild steel'), null);
  const asg = { drawingNo: 'D-1', drawingRev: '0', geometryKey: 'K' };
  assert.equal(detachReason(asg, { drawingNo: 'D-1', drawingRev: '0', revisedFlag: false, geometryKey: 'K' }), null);
  assert.match(detachReason(asg, { drawingNo: 'D-1', drawingRev: '1', revisedFlag: false, geometryKey: 'K' })!, /revised r0 → r1/);
  assert.match(detachReason(asg, { drawingNo: 'D-1', drawingRev: '0', revisedFlag: true, geometryKey: 'K' })!, /revised/);
  assert.match(detachReason(asg, { drawingNo: 'D-1', drawingRev: '0', revisedFlag: false, geometryKey: 'K2' })!, /Geometry changed/);
});

test('part-code progress pools all marks; marking allocated in delivery-date priority', () => {
  const steps = [
    { key: 'CUT', perPiece: 0 },
    { key: 'HOLE_18', perPiece: 3 },
    { key: 'MARKING', perPiece: 1 },
  ];
  const p = codeProgress([
    { refId: 'A', piecesPlanned: 10, piecesCut: 10, steps, done: { HOLE_18: 30, MARKING: 4 } },
    { refId: 'B', piecesPlanned: 6, piecesCut: 6, steps, done: { HOLE_18: 6 } },
  ]);
  assert.equal(p.planned, 16);
  assert.equal(p.cut, 16);
  // 36 holes done of 48 -> 12 pieces through punching
  assert.equal(p.ready, 12);
  assert.equal(p.pending, 4);
  assert.equal(p.steps.length, 1);
  const alloc = allocateByDelivery(12, [
    { refId: 'LANARSY|SC-1', need: 10, deliveryDue: '2026-12-20', poDate: '2026-10-01' },
    { refId: 'UPCL|CL-12', need: 6, deliveryDue: '2026-12-05', poDate: '2026-11-01' },
    { refId: 'NODATE|Q', need: 5, deliveryDue: null, poDate: '2026-01-01' },
  ]);
  assert.equal(alloc.get('UPCL|CL-12'), 6);
  assert.equal(alloc.get('LANARSY|SC-1'), 6);
  assert.equal(alloc.get('NODATE|Q'), 0);
});
