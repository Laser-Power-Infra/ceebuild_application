import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { adDrawingNo, cleanPrefix, disclaimersFor, nextAdRevision, parseItemList, partNoOf, prefixOfMark, suggestPrefix, weightCheck, type AdLine } from '../src/lib/assembly/core';
import { renderAdIndexPdf, renderAssemblyDrawingPdf } from '../src/lib/assembly/render';
import { compareRev, pendingInfo, qapGate, workingDaysBetween } from '../src/lib/approvals/register';

// Item-wise assembly drawings + approval register (Puja Agarwal, mail 01-12-2026, message 8).

test('part no = prefix + approved item no; prefixed marks kept', () => {
  assert.equal(partNoOf('4P', '5'), '4P-5');
  assert.equal(partNoOf('8P', '4P-5'), '4P-5');
  assert.equal(partNoOf(null, 'BO-3'), 'BO-3');
  assert.equal(partNoOf(null, '17'), null);
  assert.equal(partNoOf('EXCLUDE', '1'), null);
  assert.equal(prefixOfMark('LA-9B'), 'LA');
  assert.equal(prefixOfMark('12-3'), null);
  assert.equal(cleanPrefix(' 4p '), '4P');
  assert.equal(adDrawingNo('CEE-000523', '4P'), 'CB/CEE-000523/AD-4P');
});

test('assembly suggestion from mark / bought-out wording', () => {
  assert.equal(suggestPrefix('8P-1', ''), '8P');
  assert.equal(suggestPrefix('BO-4', 'M20 x 615 mm foundation/anchor bolt (Four-pole supporting structure)'), 'FB');
  assert.equal(suggestPrefix('BO-1', 'M16 x 50 bolt (Four-pole supporting structure)'), '4P');
  assert.equal(suggestPrefix('BO-12', 'M12 bolt (Lightning spike structure)'), 'LS');
  assert.equal(suggestPrefix('BO-11', 'M16 bolt (Transformer LA structure)'), 'LA');
  assert.equal(suggestPrefix('JB-2', 'PT Junction Box with support post'), '8P');
});

test('item list on a box', () => {
  assert.deepEqual(parseItemList('1-3, 7, 9a, BO-2', 'LA'), ['LA-1', 'LA-2', 'LA-3', 'LA-7', 'LA-9A', 'BO-2']);
  assert.deepEqual(parseItemList('', 'LA'), []);
});

const line = (partNo: string, kg: number, boughtOut = false, pieceId = 0): AdLine => ({ pieceId, partNo, description: partNo, section: 'ISA 50x50x6', lengthMm: 1000, totalQty: 1, unitWtKg: kg, totalWtKg: kg, boughtOut });

test('disclaimer engine: view not in BOM and BOM not in view', () => {
  const lines = [line('LA-1', 10, false, 1), line('LA-2', 5, false, 2), line('BO-11', 0, true, 3)];
  const r = disclaimersFor('LA', [{ itemNos: '1, 21', title: 'v1' }], lines);
  assert.deepEqual(
    r.disclaimers.map((d) => [d.kind, d.partNo]),
    [
      ['VIEW_NOT_BOM', 'LA-21'],
      ['BOM_NOT_VIEW', 'LA-2'],
    ],
  );
  // Bought-out lines are not flagged when the views do not list bought-outs.
  assert.ok(!r.disclaimers.some((d) => d.partNo === 'BO-11'));
  // A view without its item list: no BOM_NOT_VIEW holds (could be in that view).
  const r2 = disclaimersFor('LA', [{ itemNos: '1, 21', title: 'v1' }, { itemNos: '', title: 'v2' }], lines);
  assert.deepEqual(r2.disclaimers.map((d) => d.partNo), ['LA-21']);
  assert.deepEqual(r2.unchecked, ['v2']);
});

test('AD-00 total must equal the BOM weight; revisions', () => {
  assert.deepEqual(weightCheck([100, 50.2], 150.2), { total: 150.2, bomKg: 150.2, diff: 0, ok: true });
  assert.equal(weightCheck([100], 150).ok, false);
  assert.equal(nextAdRevision([]), 'R0');
  assert.equal(nextAdRevision(['R0', 'R1']), 'R2');
});

test('AD and AD-00 PDFs render (views from a source PDF page, part list, disclaimers)', async () => {
  const src = await PDFDocument.create();
  src.addPage([1190, 842]).drawText('APPROVED SHEET', { x: 100, y: 700, size: 40 });
  const srcBytes = await src.save();
  const out = await renderAssemblyDrawingPdf(
    {
      prefix: 'LA',
      drawingNo: 'CB/CEE-000523/AD-LA',
      revision: 'R0',
      date: '01-12-2026',
      title: 'ASSEMBLY LA',
      company: 'Ceebuild Company Pvt. Ltd.',
      client: 'LCC Engineering Pvt Ltd',
      poNumber: '42008150',
      docketNo: 'CEE-000523',
      basis: 'test',
      preparedBy: 'test',
      revNote: null,
      views: [{ title: 'Front', caption: 'sheet 1', source: { kind: 'pdf', srcKey: 'a', pageIndex: 0, box: { x: 0.05, y: 0.05, w: 0.5, h: 0.4 } } }],
      lines: [line('LA-1', 10, false, 1), line('LA-2', 5, false, 2)],
      held: ['LA-2'],
      disclaimers: [{ partNo: 'LA-21', kind: 'VIEW_NOT_BOM', pieceId: null, text: 'Item LA-21 is shown in the view but is not in the BOM.' }],
      notes: ['note'],
    },
    new Map([['a', srcBytes]]),
    null,
  );
  assert.equal(out.sheets, 2);
  assert.equal(out.steelKg, 15);
  assert.equal(out.heldKg, 5);
  assert.equal((await PDFDocument.load(out.bytes)).getPageCount(), 2);
  const idx = await renderAdIndexPdf(
    { drawingNo: 'CB/X/AD-00', revision: 'R0', date: '01-12-2026', title: 'INDEX', company: 'C', client: null, poNumber: null, docketNo: null, basis: 'b', preparedBy: 'p', revNote: null, rows: [{ drawingNo: 'CB/X/AD-LA', revision: 'R0', title: 'LA', sheets: 2, parts: 2, weightKg: 15, disclaimers: 1 }], bomKg: 20, totalKg: 15, diffKg: -5, ok: false, unassigned: [{ partNo: 'X-1', description: 'x', weightKg: 5 }], notes: [] },
    null,
  );
  assert.equal((await PDFDocument.load(idx)).getPageCount(), 1);
});

test('working days pending (Sunday off) and the > 3 working days flag', () => {
  // 01-12-2026 is a Tuesday.
  assert.equal(workingDaysBetween('2026-12-01', '2026-12-01'), 0);
  assert.equal(workingDaysBetween('2026-12-01', '2026-12-04'), 3);
  assert.equal(workingDaysBetween('2026-12-01', '2026-12-07'), 5); // Sun 06 not counted
  assert.equal(pendingInfo({ status: 'Sent', dateSent: '2026-12-01' }, '2026-12-04').overdue, false);
  assert.equal(pendingInfo({ status: 'Sent', dateSent: '2026-12-01' }, '2026-12-05').overdue, true);
  assert.equal(pendingInfo({ status: 'Approved', dateSent: '2026-12-01' }, '2026-12-20').overdue, false);
});

test('QAP gate of the inspection offer', () => {
  assert.equal(qapGate('APPROVED', []).approved, true);
  const entries = [
    { docNo: 'CB/QAP/MSDSS/001', rev: '2', status: 'Superseded', dateSent: '2026-11-20' },
    { docNo: 'CB/QAP/MSDSS/001', rev: '3', status: 'Sent', dateSent: '2026-12-01' },
  ];
  const g = qapGate('INTERNAL_REVIEW', entries);
  assert.equal(g.approved, false);
  assert.match(g.detail, /Rev 3 is sent/);
  assert.equal(qapGate(null, [{ ...entries[1], status: 'Approved with comments' }]).approved, true);
  assert.equal(qapGate(null, []).approved, false);
  assert.ok(compareRev('R10', 'R2') > 0);
});
