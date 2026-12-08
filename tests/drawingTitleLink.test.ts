import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aidwgRowKey,
  aidwgTargetRef,
  cleanRevision,
  cleanSheet,
  isFileNameFallback,
  knownNosFor,
  normaliseTitleReading,
  parseAidwgTarget,
  planTitleLinks,
  titleReadKey,
} from '../src/lib/drawingmap/titleLink';
import { drawingKey, parseDrawingFileName } from '../src/lib/drawingmap/mapping';

test('normaliser: pages cleaned, duplicates dropped, confidence 0..1, revision / sheet tidied', () => {
  const r = normaliseTitleReading({
    pages: [
      { page: 2, drawingNo: ' EPC-PD-2023-HT-007A ', revision: 'Rev. 01', sheet: 'Sheet 1 of 2', confidence: 0.95 },
      { page: 1, drawingNo: 'EPC-PD-2023-HT-007', revision: 'R0', sheet: null, confidence: 90 },
      { page: 2, drawingNo: 'DUPLICATE', confidence: 1 },
      { drawingNo: 'null', confidence: 'x' },
    ],
  });
  assert.deepEqual(r.pages, [
    { page: 1, drawingNo: 'EPC-PD-2023-HT-007', revision: '0', sheet: null, confidence: 0.9 },
    { page: 2, drawingNo: 'EPC-PD-2023-HT-007A', revision: '1', sheet: '1', confidence: 0.95 },
    { page: 4, drawingNo: null, revision: null, sheet: null, confidence: 0 },
  ]);
  assert.deepEqual(normaliseTitleReading(null), { pages: [] });
  assert.deepEqual(normaliseTitleReading({ pages: 'x' }), { pages: [] });
  assert.equal(cleanRevision('Rev A'), 'A');
  assert.equal(cleanRevision('-'), null);
  assert.equal(cleanSheet('SH-02'), '2');
});

test('file-name fallback: stored under its file name and not a known drawing no.', () => {
  const known = new Set(['EPC-PD-2023-HT-007'].map(drawingKey));
  assert.equal(isFileNameFallback({ drawingNo: 'CEEBUILD APPROVED DRAWING', fileName: 'CEEBUILD APPROVED DRAWING.pdf' }, known), true);
  assert.equal(isFileNameFallback({ drawingNo: 'EPC-PD-2023-HT-007', fileName: 'EPC-PD-2023-HT-007.pdf' }, known), false);
  assert.equal(isFileNameFallback({ drawingNo: 'EPC-PD-2023-HT-009', fileName: 'scan 12.pdf' }, known), false, 'a relabelled row is not a fallback');
});

test('known nos = BOM + master, by key; the file name then matches the longest BOM no.', () => {
  const known = knownNosFor(['EPC-PD-2023-HT-007'], ['EPC PD 2023 HT 007', 'EPC-PD-2023-HT-007A', 'X', null]);
  assert.deepEqual(known, ['EPC PD 2023 HT 007', 'EPC-PD-2023-HT-007A']);
  assert.equal(parseDrawingFileName('EPC-PD-2023-HT-007A R1.pdf', known).drawingNo, 'EPC-PD-2023-HT-007A');
  assert.equal(parseDrawingFileName('CEEBUILD APPROVED DRAWING.pdf', known).drawingNo, null);
});

const page = (p: number, no: string | null, c = 0.9, rev: string | null = null, sheet: string | null = null) => ({ page: p, drawingNo: no, revision: rev, sheet, confidence: c });

test('matcher: one drawing on every page = relabel', () => {
  const plan = planTitleLinks({ pages: [page(1, 'EPC-PD-2023-HT-008', 0.9, '1', '1'), page(2, 'EPC PD 2023 HT 008', 0.9, '1', '2')] }, ['EPC-PD-2023-HT-008']);
  assert.equal(plan.mode, 'RELABEL');
  if (plan.mode === 'RELABEL') {
    assert.equal(plan.group.drawingNo, 'EPC-PD-2023-HT-008');
    assert.deepEqual(plan.group.pages, [1, 2]);
    assert.equal(plan.group.revision, '1');
    assert.equal(plan.group.sheet, null, 'two sheets = whole drawing');
  }
});

test('matcher: combined PDF = split per wanted drawing no., exact key only, low confidence ignored', () => {
  const plan = planTitleLinks(
    {
      pages: [
        page(1, null),
        page(2, 'EPC-PD-2023-HT-007'),
        page(3, 'EPC-PD-2023-HT-007A', 0.95, '0', '1'),
        page(4, 'EPC-PD-2023-HT-07'), // not exact
        page(5, 'EPC-PD-2023-HT-010', 0.4), // too unsure
        page(6, 'EPC-PD-2023-HT-011'), // has its sheet already (not wanted)
      ],
    },
    ['EPC-PD-2023-HT-007', 'EPC-PD-2023-HT-007A', 'EPC-PD-2023-HT-010'],
  );
  assert.equal(plan.mode, 'SPLIT');
  if (plan.mode === 'SPLIT') {
    assert.deepEqual(plan.groups.map((g) => [g.drawingNo, g.pages, g.sheet, g.revision]), [
      ['EPC-PD-2023-HT-007', [2], null, null],
      ['EPC-PD-2023-HT-007A', [3], '1', '0'],
    ]);
  }
});

test('matcher: nothing wanted read = none', () => {
  assert.equal(planTitleLinks({ pages: [page(1, 'EPC-PD-2023-HT-099')] }, ['EPC-PD-2023-HT-007']).mode, 'NONE');
  assert.equal(planTitleLinks({ pages: [page(1, 'EPC-PD-2023-HT-007', 0.2)] }, ['EPC-PD-2023-HT-007']).mode, 'NONE');
  assert.equal(planTitleLinks({ pages: [] }, ['EPC-PD-2023-HT-007']).mode, 'NONE');
});

test('fix target round-trips for undo; keys', () => {
  const t = { op: 'RELABEL' as const, fileId: 5, old: { drawingNo: 'CEEBUILD APPROVED DRAWING', revision: '0', sheet: null }, drawingNo: 'EPC-PD-2023-HT-008' };
  assert.deepEqual(parseAidwgTarget(aidwgTargetRef(t)), t);
  assert.equal(parseAidwgTarget('not json'), null);
  assert.equal(parseAidwgTarget('{"op":"X","fileId":1}'), null);
  assert.equal(aidwgRowKey(5, 'EPC-PD-2023-HT-008'), '5:EPCPD2023HT008');
  assert.equal(titleReadKey('abc'), 'title1:abc');
});

// Validate before linking (Puja 08-12-2026, Lanarsy): revision on the file must match the library row.
import { linkProblem, normRevision } from '../src/lib/drawingmap/titleLink';
test('revision forms compare equal: Rev R0 = R0 = 0 = 00; letters kept', () => {
  assert.equal(normRevision('Rev R0'), '0');
  assert.equal(normRevision('R0'), '0');
  assert.equal(normRevision('00'), '0');
  assert.equal(normRevision('a'), 'A');
  assert.equal(normRevision(''), null);
});
test('a file whose revision differs from the library row is not linked (Needs check)', () => {
  assert.equal(linkProblem({ drawingNo: 'EPC-PD-2023-HT-015', revision: 'R0' }, { drawingNo: 'EPC-PD-2023-HT-015', revision: '0' }), null);
  assert.match(String(linkProblem({ drawingNo: 'EPC-PD-2023-HT-015', revision: 'R1' }, { drawingNo: 'EPC-PD-2023-HT-015', revision: '0' })), /revision on the file is R1, the library has rev 0/);
  assert.equal(linkProblem({ drawingNo: 'X', revision: null }, { drawingNo: 'X', revision: '0' }), null);
  assert.equal(linkProblem({ drawingNo: 'X', revision: '2' }, null), null);
});
