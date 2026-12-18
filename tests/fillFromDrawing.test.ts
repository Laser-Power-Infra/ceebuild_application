import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutLengthFills, fillNeeds, readDueToday } from '../src/lib/drawingmap/fillFromDrawing';

const ap = (lengthMm: number | null, sectionKey: string | null = 'FLAT50X6') => ({ drawingNo: 'CB/UPCL/01', revision: 'R0', sectionKey, lengthMm });

test('rule 267: cut length taken from the same mark on the approved drawing', () => {
  const r = cutLengthFills([
    { pieceId: 1, markNo: 'TOP-1', sectionKey: 'FLAT50X6', lengthMm: null, approved: ap(1044) },
    { pieceId: 2, markNo: 'TOP-2', sectionKey: 'FLAT50X6', lengthMm: 900, approved: ap(1000) },
    { pieceId: 3, markNo: 'ROD', sectionKey: 'RB16', lengthMm: 0, approved: ap(500, 'FLAT50X6') },
    { pieceId: 4, markNo: 'GI', sectionKey: 'FLAT40X5', lengthMm: null, approved: null },
    { pieceId: 5, markNo: 'EW', sectionKey: 'FLAT40X5', lengthMm: null, approved: ap(null) },
    { pieceId: 1, markNo: 'TOP-1', sectionKey: 'FLAT50X6', lengthMm: null, approved: ap(1044) },
  ]);
  assert.deepEqual(r.fills, [{ pieceId: 1, markNo: 'TOP-1', lengthMm: 1044, source: 'approved drawing CB/UPCL/01 R0' }]);
  // a BOM length already there is never changed; another section / no value is never guessed
  assert.deepEqual(r.notFound, ['ROD', 'GI', 'EW']);
});

test('rule 267: section written differently still matches; section not given on the drawing is accepted', () => {
  const r = cutLengthFills([
    { pieceId: 1, markNo: 'A', sectionKey: 'ISMC 75x40', lengthMm: null, approved: ap(2200, 'ISMC75X40') },
    { pieceId: 2, markNo: 'B', sectionKey: 'FLAT50X6', lengthMm: null, approved: ap(300, null) },
  ]);
  assert.equal(r.fills.length, 2);
});

test('rule 267: which fills the cannot-generate reasons call for', () => {
  assert.deepEqual(fillNeeds(['cut length missing on the BOM line']), { cutLength: true, details: false });
  assert.deepEqual(fillNeeds(['hole pattern not captured']), { cutLength: false, details: true });
  assert.deepEqual(fillNeeds(['On hold – drawing details not captured (holes / bends / welds): capture them from the approved drawing']), { cutLength: false, details: true });
  assert.deepEqual(fillNeeds(['not generated – change request open']), { cutLength: false, details: false });
});

test('rule 267: drawing read at most once per IST day', () => {
  assert.equal(readDueToday(null), true);
  const now = new Date('2026-12-18T17:00:00Z'); // 22:30 IST
  assert.equal(readDueToday(new Date('2026-12-18T01:00:00Z'), now), false); // 06:30 IST same day
  assert.equal(readDueToday(new Date('2026-12-17T18:00:00Z'), now), true); // 23:30 IST on the 17th
  assert.equal(readDueToday(new Date('2026-12-17T18:29:00Z'), new Date('2026-12-17T18:31:00Z')), true); // 23:59 -> 00:01 IST
});
