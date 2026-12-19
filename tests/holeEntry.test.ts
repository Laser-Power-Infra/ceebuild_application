import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holeEntryText, parseHoleEntry } from '../src/lib/drawingmap/holeEntry';

test('hole entry: holes, several positions, gauge and slots (Lanarsy 910 × 1737)', () => {
  const r = parseHoleEntry('18x36@50/1687 g28, 18@385/1352 g28; 10@758.5/978.5', 1737);
  assert.deepEqual(r.errors, []);
  assert.equal(r.rows.length, 3);
  assert.deepEqual(r.rows[0], { kind: 'SLOT', diaMm: 18, slotMm: 36, positionsMm: [50, 1687], gaugeMm: 28 });
  assert.deepEqual(r.rows[2], { kind: 'HOLE', diaMm: 10, slotMm: null, positionsMm: [758.5, 978.5], gaugeMm: null });
  assert.match(holeEntryText(r.rows), /Ø18×36 slot @ 50, 1687 g28/);
});

test('hole entry: nothing guessed – bad text, outside the part, slot not longer than width', () => {
  assert.equal(parseHoleEntry('', 1000).rows.length, 0);
  assert.match(parseHoleEntry('hole at 50', 1000).errors[0], /not understood/);
  assert.match(parseHoleEntry('18@1500', 1000).errors[0], /outside the part/);
  assert.match(parseHoleEntry('18x10@50', 1000).errors[0], /slot length/);
});
