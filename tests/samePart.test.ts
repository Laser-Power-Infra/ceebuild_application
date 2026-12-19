import { test } from 'node:test';
import assert from 'node:assert/strict';
import { samePartFeatures, type SamePartRow } from '../src/lib/drawingmap/samePart';
import { factoryStamp } from '../src/lib/drawingValidation/stamp';
import { finalView } from '../src/lib/fabdrawing/finalView';

// Lanarsy PO 112 (CEE-000532): 910 BELTING ANGLE-A L50X50X6 × 1737 on HT-025 … HT-029; holes read on HT-029 only.
const row = (drawingId: number, drawingNo: string, dmark = '910', lengthMm = 1737, sectionKey = 'L50X50X6'): SamePartRow => ({ drawingId, drawingNo, dmark, sectionKey, lengthMm });
const f = (drawingId: number, markNo: string, kind: string, positions: string, diaMm = 18, source = 'REFERENCE') => ({ drawingId, markNo, kind, positions, diaMm, source, note: null, toConfirm: true });
const ht029 = [f(29, '910', 'SLOT', '50,300,1437,1687'), f(29, '910', 'HOLE', '385,1352'), f(29, '910', 'HOLE', '758.5,978.5', 10)];

test('same part: mark + section + cut length on another drawing of the order → copied as REFERENCE, to confirm', () => {
  const rows = [row(25, 'EPC-PD-2023-HT-025'), row(29, 'EPC-PD-2023-HT-029')];
  const p = samePartFeatures(row(25, 'EPC-PD-2023-HT-025'), rows, ht029);
  assert.equal(p.features.length, 3);
  assert.ok(p.features.every((x) => x.source === 'REFERENCE' && x.toConfirm === true));
  assert.match(p.from!, /same part as EPC-PD-2023-HT-029\/910/);
  assert.match(String(p.features[0].note), /to confirm/);
});

test('same part: never across another cut length, section or mark', () => {
  assert.equal(samePartFeatures(row(25, 'HT-025', '910', 1940), [row(29, 'HT-029')], ht029).features.length, 0);
  assert.equal(samePartFeatures(row(25, 'HT-025', '910', 1737, 'L65X65X6'), [row(29, 'HT-029')], ht029).features.length, 0);
  assert.equal(samePartFeatures(row(25, 'HT-025', '909'), [row(29, 'HT-029', '909')], ht029).features.length, 0);
});

test('same part: candidates that disagree are not copied (stays holes not captured)', () => {
  const other = [f(28, '910', 'HOLE', '400,1337')];
  const p = samePartFeatures(row(25, 'HT-025'), [row(25, 'HT-025'), row(28, 'HT-028'), row(29, 'HT-029')], [...ht029, ...other]);
  assert.equal(p.features.length, 0);
  assert.match(p.why, /read differently/);
});

test('same part: unsure source kinds (DRAWING / REFERENCE only); own drawing is never a candidate', () => {
  const typed = [f(29, '910', 'HOLE', '385', 18, 'TYPED')];
  assert.equal(samePartFeatures(row(25, 'HT-025'), [row(29, 'HT-029')], typed).features.length, 0);
  assert.equal(samePartFeatures(row(29, 'HT-029'), [row(29, 'HT-029')], ht029).features.length, 0);
});

test('stamp: a validated part drawing without captured holes is never "approved for production"', () => {
  const v = { status: 'VALIDATED', by: 'PUJA AGARWAL', at: '2026-12-11T08:17:00Z', remarks: null };
  const s = factoryStamp({ kind: 'PART', needsClientApproval: null, clientApproved: true, validation: v, holesMissing: true });
  assert.equal(s.kind, 'VALIDATED_HOLES_MISSING');
  assert.match(s.lines[0], /HOLD PUNCHING/);
  assert.equal(factoryStamp({ kind: 'PART', needsClientApproval: null, clientApproved: true, validation: v, holesMissing: false }).kind, 'APPROVED');
});

test('final view: holes never captured are not printed as "no holes"', () => {
  assert.match(finalView({ lengthMm: 2344, holes: null })!.caption, /holes not captured/);
  assert.match(finalView({ lengthMm: 2344, holes: [] })!.caption, /no holes/);
});
