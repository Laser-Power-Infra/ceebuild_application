import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyApprovedFile,
  docRole,
  isClientDrawingDoc,
  isOurProductionNo,
  lineApprovedNo,
  linkApprovedDrawing,
  missingWhy,
  parseApprovedFileName,
  type LinkCtx,
} from '../src/lib/drawingmap/approvedLink';
import { toConfirmForMark, type ToConfirmFile } from '../src/lib/drawingmap/toConfirm';
import { mailAttachmentIsDrawing } from '../src/lib/drawingmap/mailLinks';
import { pickApprovedRef } from '../src/lib/drawingmap/approvedRef';
import { jobCardApproved } from '../src/lib/drawingmap/jobCardApproved';
import { buildMapping, type MappingInput } from '../src/lib/drawingmap/mapping';

const ctx = (over: Partial<LinkCtx> = {}): LinkCtx => ({ sheetsByPrefix: new Map(), orderSets: [], ...over });

// ---------------------------------------------------------------- our drawing nos. are never the approved drawing

test('our production / part / assembly drawing nos. are recognised', () => {
  for (const n of ['CB/CEE-000414/PD-2', 'CB/CEE-000414/PD', 'CB/CEE-000538/PD/P-M1', 'CB/O12/ITEM/P-A1', 'CB/I5/DTRF/ASSY', 'CB/CEE-000414/AD-4P', 'cb/cee-000414/pd-2'])
    assert.equal(isOurProductionNo(n), true, n);
  // Client nos. and our GA sent for approval (approved by the client = the approved drawing) are not ours.
  for (const n of ['EPC-PD-2023-HT-011', 'RDSS/ASSAM/22', 'CB/CEE-000414/GA-DP11', 'UPCL/GA/11KV-DP', null, ''])
    assert.equal(isOurProductionNo(n), false, String(n));
});

test('line: approved no. on the line; production no. in the Drawing column skipped (UPCL NC26Y-00008)', () => {
  // BOM released from a drawing capture carried our part drawing no. as "Drawing".
  assert.equal(lineApprovedNo('M1', { Drawing: 'CB/CEE-000414/PD-2' }), null);
  assert.equal(lineApprovedNo('M1', { Drawing: 'CB/O12/ITEM/P-M1' }), null);
  assert.equal(lineApprovedNo('M1', { Drawing: 'CB/CEE-000414/PD-2', approvedDrawingNo: 'UPCL/GA/11KV-DP' }), 'UPCL/GA/11KV-DP');
  // Fix line (a person) wins over the link job's value; both over the Drawing column.
  assert.equal(lineApprovedNo('M1', { Drawing: 'A-1', approvedDrawingNo: 'B-2', fixDrawingNo: 'C-3' }), 'C-3');
  assert.equal(lineApprovedNo('M1', { Drawing: 'A-1', approvedDrawingNo: 'B-2' }), 'B-2');
  assert.equal(lineApprovedNo('M1', { 'Drawing No': 'RDSS/ASSAM/22' }), 'RDSS/ASSAM/22');
  // Drawing prefix of the mark.
  assert.equal(lineApprovedNo('EPC-PD-2023-HT-011/R01', {}), 'EPC-PD-2023-HT-011');
  assert.equal(lineApprovedNo('M1', null), null);
});

// ---------------------------------------------------------------- linking rule

test('rule 1: the no. on the line wins', () => {
  const r = linkApprovedDrawing({ markNo: '4P-5', raw: { Drawing: 'LCC/4P/01' }, lengthMm: null, assemblyPrefix: '4P' }, ctx({ sheetsByPrefix: new Map([['4P', ['LCC/GA/02']]]), orderSets: ['LCC/GA/02'] }));
  assert.deepEqual([r.drawingNo, r.source], ['LCC/4P/01', 'LINE']);
});

test('rule 2: the approved sheet the assembly views are tagged on (one sheet only)', () => {
  const c = ctx({ sheetsByPrefix: new Map([['4P', ['LCC/GA/02', 'LCC GA 02']], ['8P', ['LCC/GA/03', 'LCC/GA/04']]]), orderSets: ['LCC/GA/02', 'LCC/GA/03', 'LCC/GA/04'] });
  const a = linkApprovedDrawing({ markNo: '4P-5', raw: {}, lengthMm: null, assemblyPrefix: '4P' }, c);
  assert.deepEqual([a.drawingNo, a.source], ['LCC/GA/02', 'ASSEMBLY']);
  // Prefix from the mark when the line has none.
  assert.equal(linkApprovedDrawing({ markNo: '4P-7', raw: {}, lengthMm: null }, c).drawingNo, 'LCC/GA/02');
  // Two sheets for the assembly, three drawings on the order: nothing linked, the reason given.
  const b = linkApprovedDrawing({ markNo: '8P-1', raw: {}, lengthMm: null, assemblyPrefix: '8P' }, c);
  assert.equal(b.drawingNo, null);
  assert.match(b.why, /tagged on 2 approved sheets/);
  assert.match(b.why, /3 approved drawings/);
});

test("rule 3: the order's only approved drawing set (UPCL GA), never with two sets", () => {
  const one = linkApprovedDrawing({ markNo: 'TOP-CHNL-11KV', raw: { Drawing: 'CB/CEE-000414/PD-2' }, lengthMm: 1500 }, ctx({ orderSets: ['UPCL/GA/11KV-DP', 'UPCL GA 11KV DP'] }));
  assert.deepEqual([one.drawingNo, one.source], ['UPCL/GA/11KV-DP', 'ORDER_SET']);
  const two = linkApprovedDrawing({ markNo: 'TOP-CHNL-11KV', raw: {}, lengthMm: 1500 }, ctx({ orderSets: ['UPCL/GA/11KV-DP', 'UPCL/GA/33KV-DP'] }));
  assert.equal(two.drawingNo, null);
  // Our production no. in the order set never counts.
  assert.equal(linkApprovedDrawing({ markNo: 'M1', raw: {}, lengthMm: null }, ctx({ orderSets: ['CB/CEE-000414/PD'] })).drawingNo, null);
  const none = linkApprovedDrawing({ markNo: 'M1', raw: {}, lengthMm: null }, ctx());
  assert.equal(none.drawingNo, null);
  assert.match(none.why, /no approved drawing on the order/);
});

// ---------------------------------------------------------------- drawing no. / rev from the file name

test('file name: a known (library / BOM) drawing no. in the name, with rev and sheet', () => {
  const p = parseApprovedFileName('EPC-PD-2023-HT-015 Rev 1 Sh 2.pdf', ['EPC-PD-2023-HT-015', 'EPC-PD-2023-HT-011']);
  assert.deepEqual(p, { drawingNo: 'EPC-PD-2023-HT-015', revision: '1', sheet: '2', how: 'KNOWN' });
  assert.equal(parseApprovedFileName('RDSS_ASSAM_22_R0.pdf', ['RDSS/ASSAM/22']).drawingNo, 'RDSS/ASSAM/22');
});

test('file name: a no. written after "Drg No" / "Drawing No" / "Dwg No"', () => {
  const a = parseApprovedFileName('DRG NO UPCL-GA-11KV-DP-01 R2.pdf', []);
  assert.equal(a.drawingNo, 'UPCL-GA-11KV-DP-01');
  assert.equal(a.revision, '2');
  assert.equal(a.how, 'LABELLED');
  assert.equal(parseApprovedFileName('Drawing_No_TS-4521.pdf', []).drawingNo, 'TS-4521');
  assert.equal(parseApprovedFileName('Dwg No. 4521 rev A.pdf', []).revision, 'A');
});

test('file name: no drawing no. is ever guessed', () => {
  for (const n of ['GA Drawings and BOM.pdf', 'UPCL 11KV DP structure.pdf', 'CEEBUILD APPROVED DRAWING.pdf', 'Drawing Notes 12.pdf', 'DRG NO XYZ.pdf', 'scan0001.pdf'])
    assert.equal(parseApprovedFileName(n, ['EPC-PD-2023-HT-015']).drawingNo, null, n);
});

test('verdict: clear only with a drawing no. AND a revision (file or library); else to confirm', () => {
  const lib = { drawingNo: 'EPC-PD-2023-HT-015', revision: '1' };
  assert.deepEqual(classifyApprovedFile({ drawingNo: 'EPC-PD-2023-HT-015', revision: '1', sheet: '2', how: 'KNOWN' }, lib), { status: 'CLEAR', drawingNo: 'EPC-PD-2023-HT-015', revision: '1', sheet: '2', how: 'library drawing no. in the file name' });
  // No revision on the file: the library's.
  assert.equal(classifyApprovedFile({ drawingNo: 'EPC PD 2023 HT 015', revision: null, sheet: null, how: 'KNOWN' }, lib).status, 'CLEAR');
  // Revision differs from the library = to confirm.
  const d = classifyApprovedFile({ drawingNo: 'EPC-PD-2023-HT-015', revision: 'R2', sheet: null, how: 'KNOWN' }, lib);
  assert.equal(d.status, 'TO_CONFIRM');
  assert.match(d.status === 'TO_CONFIRM' ? d.why : '', /library has rev 1/);
  // Not in the library, no revision = to confirm (never assumed); with a revision = clear.
  assert.equal(classifyApprovedFile({ drawingNo: 'UPCL-GA-01', revision: null, sheet: null, how: 'LABELLED' }, null).status, 'TO_CONFIRM');
  assert.equal(classifyApprovedFile({ drawingNo: 'UPCL-GA-01', revision: 'R0', sheet: null, how: 'LABELLED' }, null).status, 'CLEAR');
  assert.equal(classifyApprovedFile({ drawingNo: null, revision: '1', sheet: null, how: null }, null).status, 'TO_CONFIRM');
});

test('client drawing documents: DRAWING kind, or a PDF of another kind named like a drawing; never our offer / spreadsheets', () => {
  assert.equal(isClientDrawingDoc({ kind: 'DRAWING', fileName: 'scan.pdf' }), true);
  assert.equal(isClientDrawingDoc({ kind: 'PO', fileName: 'GA DRG 11KV.pdf' }), true);
  assert.equal(isClientDrawingDoc({ kind: 'PO', fileName: '42008150 - LCC - 7100.pdf' }), false);
  assert.equal(isClientDrawingDoc({ kind: 'OFFER', fileName: 'Approved drawing offer.pdf' }), false);
  assert.equal(isClientDrawingDoc({ kind: 'DRAWING', fileName: 'BOM.xlsx' }), false);
  assert.equal(docRole('GTP 11KV DP.pdf'), 'GTP');
  assert.equal(docRole('Approval letter 2333.pdf'), 'LETTER');
  assert.equal(docRole('Approval letter with drawing.pdf'), 'DRAWING');
});

test('mail attachments: PDFs of a mail about GA drawings are drawings, never the PO copy', () => {
  const text = 'Dear Sir, please find attached GA Drawings and BOM for the Structure materials.';
  assert.equal(mailAttachmentIsDrawing({ name: '11KV DP STR.pdf', kind: 'PO' }, text, 'NC26Y-00008'), true);
  assert.equal(mailAttachmentIsDrawing({ name: 'NC26Y-00008.pdf', kind: 'PO' }, text, 'NC26Y-00008'), false);
  assert.equal(mailAttachmentIsDrawing({ name: 'PO copy.pdf', kind: 'PO' }, text, 'NC26Y-00008'), false);
  assert.equal(mailAttachmentIsDrawing({ name: '11KV DP STR.pdf', kind: 'PO' }, text, 'X', ['11KV_DP_STR.pdf']), false);
  assert.equal(mailAttachmentIsDrawing({ name: '11KV DP STR.pdf', kind: 'PO' }, 'Please find our PO attached', 'X'), false);
  assert.equal(mailAttachmentIsDrawing({ name: 'BOM.xlsx', kind: 'BOM' }, text, 'X'), false);
  assert.equal(mailAttachmentIsDrawing({ name: 'any.pdf', kind: 'DRAWING' }, '', 'X'), true);
});

// ---------------------------------------------------------------- to confirm / missing

test('to-confirm files: own marks or order-level; why a mark is still missing', () => {
  const f = (id: number, scope: 'MARKS' | 'ORDER', marks: string[] = []): ToConfirmFile => ({ fileId: id, fileName: `f${id}.pdf`, href: `/api/drawings/open?id=${id}`, scope, marks, why: 'drawing no. not clear', hint: null });
  const files = [f(1, 'MARKS', ['4P-5']), f(2, 'ORDER')];
  assert.deepEqual(toConfirmForMark(files, '4p-5').map((x) => x.fileId), [1, 2]);
  assert.deepEqual(toConfirmForMark(files, 'LA-1').map((x) => x.fileId), [2]);
  assert.equal(missingWhy({ letterOnly: true, toConfirm: 2 }), 'letter only');
  assert.equal(missingWhy({ letterOnly: false, toConfirm: 1 }), 'received but drawing no. unclear');
  assert.equal(missingWhy({ letterOnly: false, toConfirm: 0 }), 'no approved drawing received');
});

test('latest approved revision shown, older revisions listed Superseded', () => {
  const r = pickApprovedRef('RDSS/ASSAM/22', [], [
    { id: 1, drawingNo: 'RDSS/ASSAM/22', revision: '0', status: 'SUPERSEDED', orderId: null },
    { id: 2, drawingNo: 'RDSS ASSAM 22', revision: '1', status: 'CURRENT', orderId: 9 },
    { id: 3, drawingNo: 'RDSS/ASSAM/22', revision: '2', status: 'CURRENT', orderId: 9 },
  ], 9);
  assert.equal(r.revision, '2');
  assert.equal(r.fileId, 3);
  assert.deepEqual(r.superseded, [
    { revision: '1', href: '/api/drawings/open?id=2' },
    { revision: '0', href: '/api/drawings/open?id=1' },
  ]);
  assert.equal(pickApprovedRef('RDSS/ASSAM/22', [], [{ id: 3, drawingNo: 'RDSS/ASSAM/22', revision: '0', status: 'CURRENT', orderId: null }]).superseded, undefined);
});

test('job card: approved link next to the part drawing, red with upload when missing, files to confirm', () => {
  const ok = jobCardApproved({ drawingNo: 'X-1', toConfirm: [], ref: { drawingNo: 'X-1', revision: '1', client: 'UPCL', letterNo: 'L-9', letterDate: '2026-12-04', href: '/api/drawings/open?id=5', fileId: 5, state: 'AVAILABLE', superseded: [{ revision: '0', href: '/api/drawings/open?id=4' }] } });
  assert.equal(ok?.state, 'AVAILABLE');
  assert.equal(ok?.label, 'Approved drawing X-1 r1 (L-9 dt 04-12-2026)');
  assert.equal(ok?.superseded.length, 1);
  const miss = jobCardApproved({ drawingNo: null, ref: null, toConfirm: [{ fileId: 7, fileName: 'GA.pdf', href: '/api/drawings/open?id=7', scope: 'ORDER', marks: [], why: 'x', hint: null }] });
  assert.equal(miss?.state, 'MISSING');
  assert.equal(miss?.label, 'Approved drawing not available');
  assert.equal(miss?.uploadHref, '/admin/drawings?upload=');
  assert.deepEqual(miss?.toConfirm, [{ fileName: 'GA.pdf', href: '/api/drawings/open?id=7', orderLevel: true }]);
  const letter = jobCardApproved({ drawingNo: 'X-2', toConfirm: [], ref: { drawingNo: 'X-2', revision: '0', client: 'SBPDCL', letterNo: '2333', letterDate: null, href: null, fileId: null, state: 'AWAITING_FILE' } });
  assert.equal(letter?.state, 'LETTER');
});

test('mapping: a library drawing without a line list links the mark (not checked), never a new indent block', () => {
  const input: MappingInput = {
    orderId: 2,
    pieces: [{ id: 1, rowNo: 1, markNo: 'M1', description: 'x', section: 'FLAT 50X6', sectionKey: 'FLAT50X6', lengthMm: 300, qtyPerSet: 2, sets: 10, totalQty: 20, totalWtKg: 14, itemKey: 'dwg:X', itemLabel: 'X', drawingNo: 'UPCL/GA/11KV-DP', drawingMark: 'M1', itemBomId: null }],
    library: [{ id: 5, drawingNo: 'UPCL/GA/11KV-DP', revision: '0', status: 'APPROVED', lines: [] }],
    files: [{ id: 11, kind: 'APPROVED', orderId: 2, drawingNo: 'UPCL/GA/11KV-DP', basisDrawingNo: null, revision: '0', sheet: null, marks: [], status: 'CURRENT', fileName: 'GA.pdf', createdAt: '2026-12-04T05:00:00.000Z' }],
    fabSets: [],
    features: new Map(),
    indent: null,
    jobs: [],
    validations: new Map(),
    substitutions: [],
  };
  const r = buildMapping(input).rows[0];
  assert.equal(r.approved?.drawingNo, 'UPCL/GA/11KV-DP');
  assert.equal(r.approved?.file?.id, 11);
  assert.ok(r.flags.some((f) => f.code === 'ORDER_LEVEL' && !f.blocking && /no line list/.test(f.text)));
  assert.ok(!r.flags.some((f) => /not on UPCL/.test(f.text)));
});
