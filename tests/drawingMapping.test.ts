import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMapping,
  indentValidation,
  issueBlockers,
  latestFiles,
  parseDrawingFileName,
  parseMarks,
  validationState,
  type DrawingFileRef,
  type MapPiece,
  type MappingInput,
} from '../src/lib/drawingmap/mapping';
import { latestLink } from '../src/lib/drawingmap/links';

const piece = (over: Partial<MapPiece> = {}): MapPiece => ({
  id: 1,
  rowNo: 1,
  markNo: 'EPC-PD-2023-HT-015/C1-2800',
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
  itemBomId: 7,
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
const base = (over: Partial<MappingInput> = {}): MappingInput => ({
  orderId: 2,
  pieces: [piece()],
  library: [{ id: 5, drawingNo: 'EPC-PD-2023-HT-015', revision: '0', status: 'APPROVED', lines: [{ markNo: 'C1', sectionKey: 'ISMC100X50', section: 'ISMC 100x50', lengthMm: 2800, qtyPerSet: 2 }] }],
  files: [file()],
  fabSets: [{ id: 3, itemBomId: 7, drawingNo: 'CB/SBPDCL/HT015', rev: 1, status: 'ISSUED', hasPdf: true, marks: ['C1'], cutting: [{ markNo: 'C1', sectionKey: 'ISMC100X50', section: 'ISMC 100x50', lengthMm: 2800, qtyPerSet: 2 }], createdAt: '2026-11-30T05:00:00.000Z' }],
  features: new Map([['bom:7|C1', { holes: 4, slots: 0, notches: 0, bends: 0, welds: 0 }]]),
  indent: { id: 9, indentNo: 'IND-2-3', status: 'DRAFT', createdAt: '2026-11-30T06:00:00.000Z', patterns: [{ sectionKey: 'ISMC100X50', barLengthMm: 5600, lineType: 'CUSTOM', count: 10, cuts: [{ markNo: 'EPC-PD-2023-HT-015/C1-2800', lengthMm: 2800 }, { markNo: 'EPC-PD-2023-HT-015/C1-2800', lengthMm: 2800 }] }] },
  jobs: [{ jobNo: 'J-2-1', markNo: 'EPC-PD-2023-HT-015/C1-2800', barLengthMm: 5600, sourceType: 'RECEIPT', piecesPlanned: 20 }],
  validations: new Map(),
  substitutions: [],
  ...over,
});

test('fully mapped line: approved + production drawing, indent line, job card, no flags', () => {
  const m = buildMapping(base());
  const r = m.rows[0];
  assert.equal(r.approved?.drawingNo, 'EPC-PD-2023-HT-015');
  assert.equal(r.approved?.mark, 'C1');
  assert.equal(r.approved?.file?.id, 11);
  assert.equal(r.production?.source, 'GENERATED');
  assert.equal(r.production?.features?.holes, 4);
  assert.deepEqual(r.indent, [{ lineType: 'CUSTOM', barLengthMm: 5600, piecesPerBar: 2, bars: 10, pieces: 20 }]);
  assert.equal(r.jobs[0].jobNo, 'J-2-1');
  assert.deepEqual(r.flags, []);
  assert.equal(r.blocking, false);
  assert.equal(r.drawingRefs, 'EPC-PD-2023-HT-015 r0 | CB/SBPDCL/HT015 r1');
  assert.equal(m.items[0].stage, 3); // approved linked, item drawing, part drawings; not validated yet
});

test('"Drawing mapping missing" when the production drawing is absent; blocks', () => {
  const m = buildMapping(base({ fabSets: [] }));
  assert.equal(m.rows[0].flags[0].code, 'MAPPING_MISSING');
  assert.match(m.rows[0].flags[0].text, /production drawing/);
  assert.equal(m.rows[0].blocking, true);
  assert.equal(m.totals.missing, 1);
});

test('missing approved drawing: not in the library', () => {
  const m = buildMapping(base({ library: [] }));
  assert.match(m.rows[0].flags[0].text, /not in the library/);
});

test('mismatch BOM vs approved drawing (length, qty) and vs production (section)', () => {
  const m = buildMapping(
    base({
      library: [{ id: 5, drawingNo: 'EPC-PD-2023-HT-015', revision: '0', status: 'APPROVED', lines: [{ markNo: 'C1', sectionKey: 'ISMC100X50', section: 'ISMC 100x50', lengthMm: 2750, qtyPerSet: 3 }] }],
      fabSets: [{ id: 3, itemBomId: 7, drawingNo: 'CB/X', rev: 0, status: 'DRAFT', hasPdf: true, marks: ['C1'], cutting: [{ markNo: 'C1', sectionKey: 'ISMC75X40', section: 'ISMC 75x40', lengthMm: 2800, qtyPerSet: 2 }], createdAt: '' }],
    }),
  );
  const codes = m.rows[0].flags.map((f) => f.code);
  assert.deepEqual(codes.sort(), ['LENGTH_MISMATCH', 'QTY_MISMATCH', 'SECTION_MISMATCH']);
  assert.equal(m.totals.mismatched, 1);
});

test('approved section substitution is not a mismatch', () => {
  const m = buildMapping(
    base({
      library: [{ id: 5, drawingNo: 'EPC-PD-2023-HT-015', revision: '0', status: 'APPROVED', lines: [{ markNo: 'C1', sectionKey: 'ISMC75X40', section: 'ISMC 75', lengthMm: 2800, qtyPerSet: 2 }] }],
      substitutions: [{ fromKey: 'ISMC75X40', toKey: 'ISMC100X50' }],
    }),
  );
  assert.deepEqual(m.rows[0].flags, []);
});

test('file missing is shown but does not block', () => {
  const m = buildMapping(base({ files: [] }));
  assert.deepEqual(m.rows[0].flags.map((f) => f.code), ['FILE_MISSING']);
  assert.equal(m.rows[0].blocking, false);
  assert.equal(m.items[0].stage, 0);
});

test('a newer revision file than the library BOM is flagged REVISED and re-checks a validation', () => {
  const accepted = { status: 'ACCEPTED' as const, lengthMm: 2800, totalQty: 20, sectionKey: 'ISMC100X50', drawingRefs: 'EPC-PD-2023-HT-015 r0 | CB/SBPDCL/HT015 r1', remark: null, byName: 'Satya', at: '2026-11-30T07:00:00.000Z' };
  const before = buildMapping(base({ validations: new Map([[1, accepted]]) }));
  assert.equal(before.rows[0].validationState, 'ACCEPTED');
  assert.equal(before.items[0].stage, 4);
  const after = buildMapping(base({ files: [file({ status: 'SUPERSEDED' }), file({ id: 12, revision: '1' })], validations: new Map([[1, accepted]]) }));
  assert.ok(after.rows[0].flags.some((f) => f.code === 'REVISED' && f.blocking));
  assert.equal(after.rows[0].approved?.file?.id, 12);
  assert.equal(after.rows[0].validationState, 'RECHECK');
});

test('uploaded part drawing (no generated set) maps by marks + basis drawing', () => {
  const m = buildMapping(base({ fabSets: [], files: [file(), file({ id: 20, kind: 'PRODUCTION', drawingNo: 'PD-HT015-C1', basisDrawingNo: 'EPC PD 2023 HT 015', marks: ['C1'] })] }));
  assert.equal(m.rows[0].production?.source, 'UPLOADED');
  assert.equal(m.rows[0].production?.fileId, 20);
  assert.equal(m.rows[0].blocking, false);
});

test('validation state follows changes of the line', () => {
  const v = { status: 'ACCEPTED' as const, lengthMm: 2800, totalQty: 20, sectionKey: 'X', drawingRefs: 'a', remark: null, byName: null, at: '' };
  assert.equal(validationState(null, { lengthMm: 1, totalQty: 1, sectionKey: 'X' }, 'a'), 'PENDING');
  assert.equal(validationState(v, { lengthMm: 2800, totalQty: 20, sectionKey: 'X' }, 'a'), 'ACCEPTED');
  assert.equal(validationState(v, { lengthMm: 2700, totalQty: 20, sectionKey: 'X' }, 'a'), 'RECHECK');
  assert.equal(validationState({ ...v, status: 'CORRECTION' }, { lengthMm: 2800, totalQty: 20, sectionKey: 'X' }, 'a'), 'CORRECTED');
});

test('indent validation and issue blockers', () => {
  const ind = { status: 'DRAFT', createdAt: '2026-11-30T06:00:00.000Z' };
  const pending = buildMapping(base()).rows;
  const v1 = indentValidation(ind, pending);
  assert.equal(v1.state, 'UNVALIDATED');
  assert.deepEqual(issueBlockers(pending, v1, false), ['Unvalidated: production has confirmed 0 of 1 BOM lines.']);

  const acc = { status: 'ACCEPTED' as const, lengthMm: 2800, totalQty: 20, sectionKey: 'ISMC100X50', drawingRefs: 'EPC-PD-2023-HT-015 r0 | CB/SBPDCL/HT015 r1', remark: null, byName: 'Satya', at: '2026-11-30T07:00:00.000Z' };
  const ok = buildMapping(base({ validations: new Map([[1, acc]]) })).rows;
  assert.equal(indentValidation(ind, ok).state, 'VALIDATED');
  assert.deepEqual(issueBlockers(ok, indentValidation(ind, ok), false), []);

  const corrected = buildMapping(base({ validations: new Map([[1, { ...acc, status: 'CORRECTION' as const }]]) })).rows;
  assert.equal(indentValidation(ind, corrected).state, 'REGENERATE');
  assert.equal(indentValidation({ status: 'ISSUED', createdAt: '' }, pending).state, 'NOT_REQUIRED');

  const flagged = buildMapping(base({ fabSets: [], validations: new Map([[1, acc]]) })).rows;
  const vf = indentValidation(ind, flagged);
  // Rule 265 (Puja 18-12-2026): a drawing flag never holds the indent.
  assert.ok(issueBlockers(flagged, vf, false).every((b) => !/Drawing mapping missing/.test(b)));
  // The validation still counts.
  assert.ok(issueBlockers(flagged, vf, true).every((b) => !/flagged/.test(b)));
});

test('latest file per drawing + sheet; superseded stays out', () => {
  const l = latestFiles([file({ id: 1, revision: '0' }), file({ id: 2, revision: '2' }), file({ id: 3, revision: '1' }), file({ id: 4, revision: '3', status: 'SUPERSEDED' }), file({ id: 5, sheet: '2' })]);
  assert.deepEqual(l.map((f) => f.id).sort(), [2, 5]);
});

test('drawing no. / rev / sheet from the file name', () => {
  const known = ['EPC-PD-2023-HT-015', 'EPC-PD-2023-HT-01', 'EPC-PD-2023-HT-022A'];
  assert.deepEqual(parseDrawingFileName('EPC-PD-2023-HT-015 Rev 1 Sh 2.pdf', known), { drawingNo: 'EPC-PD-2023-HT-015', revision: '1', sheet: '2' });
  assert.deepEqual(parseDrawingFileName('epc_pd_2023_ht_022a_R2.pdf', known), { drawingNo: 'EPC-PD-2023-HT-022A', revision: '2', sheet: null });
  assert.equal(parseDrawingFileName('Fencing layout.pdf', known).drawingNo, null);
  assert.deepEqual(parseMarks('c1, C2; r01\n'), ['C1', 'C2', 'R01']);
});

test('in-app link opens the latest revision', () => {
  assert.equal(latestLink('APPROVED', 'EPC-PD-2023-HT-015', { sheet: '2', orderId: 4 }), '/api/drawings/open?kind=APPROVED&no=EPC-PD-2023-HT-015&sheet=2&order=4');
});

test('own approved sheet of the named drawing no. wins over other PO documents; a named drawing is never lent to another line', () => {
  const oid = base().orderId;
  const files = [
    file({ id: 31, orderId: oid, drawingNo: '107_GTP Vendor Approval', fileName: '107_GTP Vendor Approval.pdf' }),
    file({ id: 32, orderId: oid, drawingNo: 'LPIPL/RDSS/PM/25', fileName: 'PM-25.pdf', marks: ['DP-1'] }),
    file({ id: 33, orderId: oid, drawingNo: 'LPIPL/RDSS/PM/01', fileName: 'PM-01.pdf' }),
  ];
  const pieces = [
    piece({ id: 1, markNo: 'DP-1', drawingMark: 'DP-1', drawingNo: 'LPIPL/RDSS/PM/25' }),
    piece({ id: 2, markNo: '8SC-1', drawingMark: '8SC-1', drawingNo: 'LPIPL/RDSS/PM/01' }),
    piece({ id: 3, markNo: 'DP-9', drawingMark: 'DP-9', drawingNo: null }),
  ];
  const rows = buildMapping(base({ library: [], pieces, files: files.slice(1) })).rows;
  assert.deepEqual(rows.map((r) => r.approved?.file?.id ?? null), [32, 33, null]);
  assert.equal(buildMapping(base({ library: [], pieces, files })).rows[0].approved?.file?.id, 32);
});
