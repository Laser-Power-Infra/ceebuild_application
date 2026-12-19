// LANARSY_L50_HOLES_1812 (Puja 18-12-2026): Lanarsy L50x50x6 part drawings as per the SBPDCL approved drawings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { l50Features, l50SheetFits, matchL50Mark, parseL50Input, LANARSY_PO_DEFAULT } from '../src/lib/drawingmap/lanarsyL50Holes';
import { capturedGeometry, holesRemakeDecision } from '../src/lib/drawingmap/holesCapture';

test('marks of the Lanarsy BOM map to their approved pattern', () => {
  assert.equal(matchL50Mark('EPC-PD-2023-HT-010/R09-2344')?.kind, 'B2344');
  assert.equal(matchL50Mark('EPC-PD-2023-HT-014/R08')?.kind, 'B2344');
  assert.equal(matchL50Mark('EPC-PD-2023-HT-028/907')?.kind, 'B2296');
  assert.equal(matchL50Mark('EPC-PD-2023-HT-029/908')?.kind, 'B2234');
  assert.equal(matchL50Mark('EPC-PD-2023-HT-029/909')?.kind, 'L1940');
  assert.equal(matchL50Mark('EPC-PD-2023-HT-025/910')?.kind, 'L1737');
  assert.equal(matchL50Mark('EPC-PD-2023-HT-010/R01'), null);
  assert.equal(matchL50Mark('EPC-PD-2023-HT-022/911'), null);
});

test('only L50X50X6 with the approved length is changed', () => {
  const p = matchL50Mark('EPC-PD-2023-HT-025/910')!.pattern;
  assert.equal(l50SheetFits(p, { section: 'L50X50X6', lengthMm: 1737 }).ok, true);
  assert.equal(l50SheetFits(p, { section: 'ISA 50x50x6', lengthMm: 1737 }).ok, true);
  assert.equal(l50SheetFits(p, { section: 'L65X65X6', lengthMm: 1737 }).ok, false);
  assert.equal(l50SheetFits(p, { section: 'L50X50X6', lengthMm: 1740 }).ok, false);
});

test('features: approved positions, gauge 28, chain adds up to the length', () => {
  const m = matchL50Mark('EPC-PD-2023-HT-029/910')!;
  const fs = l50Features('X', m);
  const slot = fs.find((f) => f.kind === 'SLOT')!;
  assert.deepEqual(slot.positionsMm, [30, 211, 357, 1380, 1526, 1707]);
  assert.equal(slot.offsetMm, 28);
  assert.deepEqual(fs.find((f) => f.kind === 'HOLE')!.positionsMm, [758, 978]);
  for (const k of ['EPC-PD-2023-HT-010/R08', 'EPC-PD-2023-HT-025/907', 'EPC-PD-2023-HT-028/909']) {
    const mm = matchL50Mark(k)!;
    for (const f of l50Features('X', mm)) for (const p of f.positionsMm) assert.ok(p >= 0 && p <= mm.pattern.lengthMm);
  }
  const bc = l50Features('X', matchL50Mark('EPC-PD-2023-HT-028/907')!).filter((f) => f.kind === 'NOTCH');
  assert.equal(bc.length, 2);
});

test('replace: wrong holes on the sheet are replaced by the approved ones', () => {
  const cap = capturedGeometry(l50Features('M', matchL50Mark('EPC-PD-2023-HT-029/910')!));
  const sheet = { ref: 'DF:1', drawingNo: 'D', revision: '0', perMark: true, data: { section: 'L50X50X6', lengthMm: 1737, holes: [{ diaMm: 18, positionMm: 385 }], bends: null }, features: 2 };
  const keep = holesRemakeDecision({ mark: 'M', sheet, validation: null, captured: { ...cap, from: 'x' }, openRequests: 0 });
  assert.equal(keep.action, 'KEEP');
  const d = holesRemakeDecision({ mark: 'M', sheet, validation: null, captured: { ...cap, from: 'x' }, openRequests: 0, replace: true });
  assert.equal(d.action, 'REMAKE');
  assert.deepEqual(d.data!.holes!.map((h) => h.positionMm), [758, 978]);
  assert.equal(d.features!.filter((f) => f.kind === 'SLOT').length, 6);
});

test('input: empty = the Lanarsy PO', () => {
  assert.deepEqual(parseL50Input(null).pos, [LANARSY_PO_DEFAULT]);
  assert.deepEqual(parseL50Input({ po: 'A|B' }).pos, ['A', 'B']);
});

test('2344 bracing gets the Detail A end corner cut at both ends; kinds filter parsed', () => {
  const m = matchL50Mark('EPC-PD-2023-HT-013/R08')!;
  const notches = l50Features('EPC-PD-2023-HT-013/R08', m).filter((f) => f.kind === 'NOTCH');
  assert.equal(notches.length, 2);
  assert.deepEqual(notches.map((n) => n.positionsMm[0]), [0, 2344]);
  assert.equal(notches[0].diaMm, 14);
  assert.equal(notches[0].weldLength, 28);
  assert.deepEqual(parseL50Input({ kinds: 'b2344' }).kinds, ['B2344']);
  assert.deepEqual(parseL50Input(null).kinds, []);
});

