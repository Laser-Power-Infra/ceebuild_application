// Backlog 1.5 / 1.6 (rule 219): Approved via (item) count per utility, not-mapped reasons, bought-outs, auto-map rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMapping, markKey, type DrawingFileRef, type MapPiece, type MappingInput } from '../src/lib/drawingmap/mapping';
import {
  autoMapMark,
  byOrderText,
  capturedMarks,
  isBoughtOutPiece,
  libraryRowsFor,
  notMappedReason,
  ownSheetCounts,
  ownSheetLabel,
  reasonCounts,
  type AutoMapCtx,
  type AutoMapMark,
} from '../src/lib/drawingmap/notMapped';
import { ownSheetText } from '../src/lib/drawingValidation/sheet';

const piece = (over: Partial<MapPiece> = {}): MapPiece => ({
  id: 1,
  rowNo: 1,
  markNo: 'EPC-PD-2023-HT-015/C1',
  description: 'Cross arm',
  section: 'ISMC 100x50',
  sectionKey: 'ISMC100X50',
  lengthMm: 2800,
  qtyPerSet: 2,
  sets: 10,
  totalQty: 20,
  totalWtKg: 512,
  itemKey: 'dwg:HT015',
  itemLabel: '3 pole (HT-015)',
  drawingNo: 'EPC-PD-2023-HT-015',
  drawingMark: 'C1',
  itemBomId: null,
  ...over,
});
const file = (over: Partial<DrawingFileRef> = {}): DrawingFileRef => ({
  id: 11,
  kind: 'APPROVED',
  orderId: null,
  drawingNo: 'EPC-PD-2023-HT-015',
  basisDrawingNo: null,
  revision: '0',
  sheet: null,
  marks: [],
  status: 'CURRENT',
  fileName: 'HT-015.pdf',
  createdAt: '2026-11-30T05:00:00.000Z',
  ...over,
});
const input = (over: Partial<MappingInput> = {}): MappingInput => ({
  orderId: 2,
  pieces: [piece()],
  library: [{ id: 5, drawingNo: 'EPC-PD-2023-HT-015', revision: '0', status: 'APPROVED', utility: 'SBPDCL', lines: [{ markNo: 'C1', sectionKey: 'ISMC100X50', section: 'ISMC 100x50', lengthMm: 2800, qtyPerSet: 2 }] }],
  files: [file()],
  fabSets: [],
  features: new Map(),
  indent: null,
  jobs: [],
  validations: new Map(),
  substitutions: [],
  ...over,
});

// ------------------------------------------------------------------ 1.5 approved via (item)

test('approved via (item): validated against the item sheet, own sheet awaited, utility of the approval kept', () => {
  const r = buildMapping(
    input({
      library: [
        { id: 5, drawingNo: 'EPC-PD-2023-HT-014', revision: '0', status: 'APPROVED', approvedVia: 'CB/2025/CHN-ANG-FLT-24', utility: 'SBPDCL', lines: [{ markNo: 'C1', sectionKey: 'ISMC100X50', section: 'ISMC 100x50', lengthMm: 2800, qtyPerSet: 2 }] },
        { id: 6, drawingNo: 'CB/2025/CHN-ANG-FLT-24', revision: '0', status: 'APPROVED', utility: 'SBPDCL', lines: [] },
      ],
      pieces: [piece({ markNo: 'EPC-PD-2023-HT-014/C1', drawingNo: 'EPC-PD-2023-HT-014' })],
      files: [file({ id: 40, drawingNo: 'CB/2025/CHN-ANG-FLT-24', fileName: 'CHN-ANG-FLT-24.pdf' })],
    }),
  ).rows[0];
  assert.equal(r.approved?.file?.id, 40);
  assert.equal(r.approved?.via, 'CB/2025/CHN-ANG-FLT-24');
  assert.equal(r.approved?.utility, 'SBPDCL');
  assert.ok(r.flags.some((f) => f.code === 'OWN_SHEET_AWAITED' && !f.blocking));
  assert.ok(!r.flags.some((f) => f.code === 'FILE_MISSING'));
  assert.equal(r.approvedMiss, null);
});

test('own sheet awaited: counted per utility with the drawings to chase; label falls back to client', () => {
  const by = ownSheetCounts([
    { ownSheet: { drawingNo: 'EPC-PD-2023-HT-014', utility: 'SBPDCL' } },
    { ownSheet: { drawingNo: 'EPC-PD-2023-HT-014', utility: 'SBPDCL' } },
    { ownSheet: { drawingNo: 'EPC-PD-2023-HT-028', utility: 'SBPDCL' } },
    { ownSheet: { drawingNo: 'UP-77', utility: null } },
    { ownSheet: null },
    {},
  ]);
  assert.deepEqual(by[0], { label: 'own SBPDCL sheet awaited', marks: 3, drawings: ['EPC-PD-2023-HT-014', 'EPC-PD-2023-HT-028'] });
  assert.deepEqual(by[1], { label: 'own client sheet awaited', marks: 1, drawings: ['UP-77'] });
  assert.equal(ownSheetLabel('  '), 'own client sheet awaited');
  assert.equal(ownSheetText({ ownSheetAwaited: 4, ownSheetBy: by }), 'own SBPDCL sheet awaited: 3 · own client sheet awaited: 1');
  assert.equal(ownSheetText({ ownSheetAwaited: 0, ownSheetBy: [] }), '');
  assert.equal(ownSheetText({ ownSheetAwaited: 5 }), 'own client sheet awaited: 5');
});

// ------------------------------------------------------------------ 1.6 reasons

test('approvedMiss: no drawing no. / not in the library / mark not on the drawing', () => {
  const rows = buildMapping(
    input({
      pieces: [
        piece({ id: 1, drawingNo: null, markNo: 'X9', drawingMark: 'X9' }),
        piece({ id: 2, drawingNo: 'EPC-PD-2023-HT-099', markNo: 'EPC-PD-2023-HT-099/C1' }),
        piece({ id: 3, markNo: 'EPC-PD-2023-HT-015/Z7', drawingMark: 'Z7' }),
        piece({ id: 4 }),
      ],
    }),
  ).rows;
  assert.deepEqual(
    rows.map((r) => r.approvedMiss),
    ['NO_DRAWING_NO', 'NOT_IN_LIBRARY', 'MARK_NOT_ON_SHEET', null],
  );
  assert.deepEqual(
    rows.map((r) => r.drawingMark),
    ['X9', 'C1', 'Z7', 'C1'],
  );
});

test('notMappedReason: bought-out first, then the approved side, then the part drawing', () => {
  assert.equal(notMappedReason({ boughtOut: true, approvedMiss: 'NO_DRAWING_NO', sheetOnFile: false, partDrawing: false }), 'BOUGHT_OUT');
  assert.equal(notMappedReason({ boughtOut: false, approvedMiss: 'NOT_IN_LIBRARY', sheetOnFile: false, partDrawing: true }), 'NOT_IN_LIBRARY');
  assert.equal(notMappedReason({ boughtOut: false, approvedMiss: null, sheetOnFile: false, partDrawing: true }), 'SHEET_NOT_ON_FILE');
  assert.equal(notMappedReason({ boughtOut: false, approvedMiss: null, sheetOnFile: true, partDrawing: false }), 'PART_DRAWING');
  assert.equal(notMappedReason({ boughtOut: false, approvedMiss: null, sheetOnFile: true, partDrawing: true }), null);
});

test('bought-out: BO / JB prefix, Category column, no section and no weight; a threaded stay rod is fabricated', () => {
  assert.equal(isBoughtOutPiece({ markNo: 'BO-3', section: 'M16 x 50', totalWtKg: 4 }), true);
  assert.equal(isBoughtOutPiece({ markNo: 'JB-1', section: null, totalWtKg: 12 }), true);
  assert.equal(isBoughtOutPiece({ markNo: '17', section: 'M16 bolt', totalWtKg: 3, raw: { Category: 'Bought-out' } }), true);
  assert.equal(isBoughtOutPiece({ markNo: '18', section: 'M16', totalWtKg: 3, raw: { Category: 'Fasteners' } }), true);
  assert.equal(isBoughtOutPiece({ markNo: 'W1', section: null, totalWtKg: null }), true);
  assert.equal(isBoughtOutPiece({ markNo: 'SR-1', section: 'RD 16', totalWtKg: 25, raw: { Category: 'Structure' } }), false);
  assert.equal(isBoughtOutPiece({ markNo: '4P-5', section: 'ISA 50x50x5', totalWtKg: 40 }), false);
});

test('by order and reason: counts per reason, only reasons present', () => {
  const rows = [
    { order: 'PO 112', reason: 'NO_DRAWING_NO' as const },
    { order: 'PO 112', reason: 'NO_DRAWING_NO' as const },
    { order: 'PO 112', reason: 'PART_DRAWING' as const },
    { order: 'NC26Y-00008', reason: 'NOT_IN_LIBRARY' as const },
  ];
  assert.deepEqual(byOrderText(rows), [
    { order: 'PO 112', marks: 3, text: 'no drawing no. on the BOM line 2 · part drawing not generated yet 1' },
    { order: 'NC26Y-00008', marks: 1, text: 'drawing not in the library 1' },
  ]);
  assert.equal(reasonCounts(rows).NO_DRAWING_NO, 2);
  assert.equal(reasonCounts(rows).BOUGHT_OUT, 0);
});

// ------------------------------------------------------------------ live mapping rules

test('mark text as printed: R01 = R1 (one match only), never two marks', () => {
  const lib = (lines: string[]) => [{ id: 5, drawingNo: 'EPC-PD-2023-HT-015', revision: '0', status: 'APPROVED', lines: lines.map((m) => ({ markNo: m, sectionKey: 'ISMC100X50', section: 'ISMC 100x50', lengthMm: 2800, qtyPerSet: 2 })) }];
  assert.equal(markKey('R-01'), 'R1');
  assert.equal(markKey('A 010'), 'A10');
  const one = buildMapping(input({ library: lib(['R1', 'R2']), pieces: [piece({ markNo: 'EPC-PD-2023-HT-015/R01', drawingMark: 'R01' })] })).rows[0];
  assert.equal(one.approved?.drawingNo, 'EPC-PD-2023-HT-015');
  assert.equal(one.approvedMiss, null);
  const two = buildMapping(input({ library: lib(['R1', 'R-1']), pieces: [piece({ markNo: 'EPC-PD-2023-HT-015/R01', drawingMark: 'R01' })] })).rows[0];
  assert.equal(two.approved, null);
  assert.equal(two.approvedMiss, 'MARK_NOT_ON_SHEET');
});

test('sheet / page -> mark: mark listed on the approved sheet of the named drawing is linked, not checked', () => {
  const r = buildMapping(input({ pieces: [piece({ markNo: 'EPC-PD-2023-HT-015/C7', drawingMark: 'C7' })], files: [file({ id: 12, marks: [], pageMarks: ['C1', 'C7'], sheet: '2' })] })).rows[0];
  assert.equal(r.approved?.file?.id, 12);
  assert.equal(r.approved?.lengthMm, null);
  assert.ok(r.flags.some((f) => f.code === 'ORDER_LEVEL' && /C7 is on the approved sheet/.test(f.text)));
  assert.equal(r.approvedMiss, null);
  // Not on any sheet: stays "mark not found on the sheet".
  const n = buildMapping(input({ pieces: [piece({ markNo: 'EPC-PD-2023-HT-015/C9', drawingMark: 'C9' })], files: [file({ marks: ['C1'] })] })).rows[0];
  assert.equal(n.approved, null);
  assert.equal(n.approvedMiss, 'MARK_NOT_ON_SHEET');
});

// ------------------------------------------------------------------ auto-map (job rules)

const ctx = (over: Partial<AutoMapCtx> = {}): AutoMapCtx => ({
  library: [
    { drawingNo: 'EPC-PD-2023-HT-015', lines: [{ markNo: 'C1', sectionKey: 'ISMC100X50', lengthMm: 2800 }] },
    { drawingNo: 'EPC-PD-2023-HT-016', lines: [{ markNo: 'B2', sectionKey: 'ISA50X50X5', lengthMm: 900 }] },
    { drawingNo: 'EPC-PD-2023-HT-017', lines: [{ markNo: 'B2', sectionKey: 'ISA50X50X5', lengthMm: 900 }] },
  ],
  orderNos: ['EPC-PD-2023-HT-015', 'EPC-PD-2023-HT-016'],
  sheets: [],
  captured: [],
  ...over,
});
const mk = (over: Partial<AutoMapMark> = {}): AutoMapMark => ({ mark: 'C1', drawingNo: null, sectionKey: 'ISMC100X50', lengthMm: 2800, reason: 'NO_DRAWING_NO', ...over });

test('rule 1 – drawing no. on the line -> library row: tail of the library no. / revision suffix, one match only', () => {
  const lib = ctx().library;
  assert.deepEqual(libraryRowsFor('HT-015', lib).map((d) => d.drawingNo), ['EPC-PD-2023-HT-015']);
  assert.deepEqual(libraryRowsFor('EPC-PD-2023-HT-015 R1', lib).map((d) => d.drawingNo), ['EPC-PD-2023-HT-015']);
  assert.deepEqual(libraryRowsFor('HT', lib), []);
  const r = autoMapMark(mk({ drawingNo: 'HT-015', reason: 'NOT_IN_LIBRARY' }), ctx());
  assert.equal(r.status, 'MAPPED');
  assert.equal(r.status === 'MAPPED' && r.drawingNo, 'EPC-PD-2023-HT-015');
  assert.equal(r.status === 'MAPPED' && r.rule, 'DRAWING_NO');
  // The library drawing does not carry the mark: not a match.
  assert.equal(autoMapMark(mk({ mark: 'Q5', drawingNo: 'HT-015', reason: 'NOT_IN_LIBRARY' }), ctx()).status, 'MANUAL');
  // A drawing no. written on the line is never swapped for another drawing (no sheet / line rule after rule 1).
  const sheetOther = autoMapMark(mk({ drawingNo: 'XYZ-123', reason: 'NOT_IN_LIBRARY' }), ctx({ sheets: [{ drawingNo: 'EPC-PD-2023-HT-015', marks: ['C1'] }] }));
  assert.equal(sheetOther.status, 'MANUAL');
});

test('rule 2 – sheet / page listing the mark; several drawings = manual with the candidates', () => {
  const one = autoMapMark(mk(), ctx({ sheets: [{ drawingNo: 'EPC-PD-2023-HT-015', marks: ['C01'] }] }));
  assert.equal(one.status === 'MAPPED' && one.rule, 'SHEET');
  const two = autoMapMark(mk({ mark: 'B2' }), ctx({ sheets: [{ drawingNo: 'EPC-PD-2023-HT-016', marks: ['B2'] }, { drawingNo: 'EPC-PD-2023-HT-017', marks: ['B2'] }] }));
  assert.equal(two.status, 'MANUAL');
  assert.deepEqual(two.status === 'MANUAL' && two.candidates, ['EPC-PD-2023-HT-016', 'EPC-PD-2023-HT-017']);
  // A sheet whose drawing is not in the library is not a candidate.
  assert.equal(autoMapMark(mk({ mark: 'Z1', sectionKey: null, lengthMm: null }), ctx({ sheets: [{ drawingNo: 'NOT-IN-LIB-1', marks: ['Z1'] }] })).status, 'MANUAL');
});

test("rule 3 – mark + section + length on the order's library drawings only", () => {
  // B2 is on HT-016 (order) and HT-017 (not the order's): one clear match.
  const r = autoMapMark(mk({ mark: 'B2', sectionKey: 'ISA50X50X5', lengthMm: 900 }), ctx());
  assert.equal(r.status === 'MAPPED' && r.drawingNo, 'EPC-PD-2023-HT-016');
  assert.equal(r.status === 'MAPPED' && r.rule, 'LIBRARY_LINE');
  // Length differs: no match.
  assert.equal(autoMapMark(mk({ mark: 'B2', sectionKey: 'ISA50X50X5', lengthMm: 950 }), ctx()).status, 'MANUAL');
  // Both drawings are the order's: several = manual.
  assert.equal(autoMapMark(mk({ mark: 'B2', sectionKey: 'ISA50X50X5', lengthMm: 900 }), ctx({ orderNos: ['EPC-PD-2023-HT-016', 'EPC-PD-2023-HT-017'] })).status, 'MANUAL');
});

test('rule 4 – mark read on a captured approved sheet (title block drawing no. per page)', () => {
  const cap = capturedMarks(
    { drawingNo: 'CEEBUILD APPROVED DRAWING' },
    { header: { drawingNo: { value: null } }, members: [{ mark: 'K4', page: 2 }, { mark: 'K5', page: 3 }, { mark: null, page: 2 }] },
    { pages: [{ page: 2, drawingNo: 'EPC-PD-2023-HT-017' }, { page: 3, drawingNo: null }] },
  );
  assert.deepEqual(cap, [{ drawingNo: 'EPC-PD-2023-HT-017', marks: ['K4'] }]);
  const r = autoMapMark(mk({ mark: 'K4', sectionKey: null, lengthMm: null }), ctx({ captured: cap }));
  assert.equal(r.status === 'MAPPED' && r.rule, 'CAPTURED');
  assert.equal(r.status === 'MAPPED' && r.drawingNo, 'EPC-PD-2023-HT-017');
  // One-drawing capture without a title reading: the header drawing no.
  assert.deepEqual(capturedMarks({ drawingNo: 'F' }, { header: { drawingNo: { value: 'HT-9' } }, members: [{ mark: 'a1' }] }, null), [{ drawingNo: 'HT-9', marks: ['A1'] }]);
});

test('never guessed: a person-set drawing no., bought-outs, sheet / part-drawing reasons and no match', () => {
  assert.equal(autoMapMark(mk({ personFixed: true }), ctx({ sheets: [{ drawingNo: 'EPC-PD-2023-HT-015', marks: ['C1'] }] })).status, 'MANUAL');
  assert.equal(autoMapMark(mk({ reason: 'BOUGHT_OUT' }), ctx()).status, 'SKIP');
  assert.equal(autoMapMark(mk({ reason: 'SHEET_NOT_ON_FILE' }), ctx()).status, 'SKIP');
  assert.equal(autoMapMark(mk({ reason: 'PART_DRAWING' }), ctx()).status, 'SKIP');
  assert.equal(autoMapMark(mk({ reason: 'MARK_NOT_ON_SHEET', drawingNo: 'EPC-PD-2023-HT-015', mark: 'Q1' }), ctx()).status, 'MANUAL');
  assert.equal(autoMapMark(mk({ mark: 'Q1', sectionKey: null, lengthMm: null }), ctx()).status, 'MANUAL');
});
