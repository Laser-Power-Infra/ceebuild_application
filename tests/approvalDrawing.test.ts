import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  approvalGroupKey,
  arrangementOf,
  finishText,
  gaDrawingNo,
  gaItemCode,
  gaTotals,
  markFamily,
  nextRevision,
  polesOf,
  renderApprovalDrawingPdf,
  sheetCount,
  uniqueCode,
  type GaModel,
  type GaPart,
} from '../src/lib/fabdrawing/approvalDrawing';
import { APPROVAL_LABEL, APPROVAL_STATUSES } from '../src/lib/fabdrawing/approvalStatus';

const part = (p: Partial<GaPart>): GaPart => ({ mark: 'X', member: 'm', section: 'FLAT 50X6', lengthMm: 1000, qtyPerSet: 1, sets: 1, totalQty: null, unitWtKg: 2.355, category: 'STRUCTURE', ...p });

test('drawing no. CB/<docket>/GA-<item> and revisions R0, R1 ...', () => {
  assert.equal(gaDrawingNo('CEE-000532', 'HT011'), 'CB/CEE-000532/GA-HT011');
  assert.equal(nextRevision([]), 'R0');
  assert.equal(nextRevision(['R0']), 'R1');
  assert.equal(nextRevision(['R0', 'R2', 'R1']), 'R3');
  assert.equal(uniqueCode('CL', new Set(['CL', 'CL-2'])), 'CL-3');
  assert.equal(uniqueCode('DP', new Set(['CL'])), 'DP');
});

test('item code from the client drawing no., the structure name or the mark family', () => {
  assert.equal(gaItemCode({ drawingRef: 'EPC-PD-2023-HT-011' }), 'HT011');
  assert.equal(gaItemCode({ drawingRef: 'EPC-PD-2023-HT-007A' }), 'HT007A');
  // A note is not a drawing no.: falls back to the name.
  assert.equal(gaItemCode({ drawingRef: 'Satwik approved drg (KESCo sign 19-09-2026)', name: 'Type A enclosure' }), 'TAE');
  assert.equal(gaItemCode({ family: 'STP-CL' }), 'STPCL');
});

test('mark families group loose components of a register PO', () => {
  assert.equal(markFamily('STP-CL-2'), 'STP-CL');
  assert.equal(markFamily('CL-11(1)'), 'CL');
  assert.equal(markFamily('DTR-DP-7C'), 'DTR-DP');
  assert.equal(markFamily('DCL-1-50'), 'DCL');
  assert.equal(markFamily('EPC-PD-2023-HT-011/R01'), 'R01');
  assert.equal(approvalGroupKey('dwg:NONE', 'CL-4'), 'dwg:NONE|fam:CL');
  assert.equal(approvalGroupKey('dwg:EPCPD2023HT011', 'X/R01'), 'dwg:EPCPD2023HT011');
  assert.equal(approvalGroupKey('bom:6|Type A enclosure', '1-FCA-1'), 'bom:6|Type A enclosure');
});

test('arrangement view per item type; poles from the name', () => {
  assert.equal(arrangementOf('DTR Fencing · Type A enclosure', [part({})]), 'DTR_FENCING');
  assert.equal(arrangementOf('11KV on DP 11M Angular Position', [part({ section: 'ISMC 100X50' })]), 'POLE');
  assert.equal(arrangementOf('Marks CL-* (5 marks)', [part({})]), 'MEMBERS');
  assert.equal(polesOf('11KV 4 Pole on 11M'), 4);
  assert.equal(polesOf('11KV on DP 11M'), 2);
  assert.equal(polesOf('11KV Double Pole 9Mtr'), 2);
  assert.equal(polesOf('11KV on Single Pole'), 1);
});

test('totals: weight per set only when every line is for the same sets; order total always', () => {
  const same = gaTotals([part({ qtyPerSet: 2, sets: 3, unitWtKg: 21.032 }), part({ qtyPerSet: 8, sets: 3, unitWtKg: 1.818 })]);
  assert.equal(same.sets, 3);
  assert.equal(same.perSetKg, 56.608);
  assert.equal(same.orderKg, 169.824);
  assert.equal(same.pieces, 30);
  const mixed = gaTotals([part({ sets: 600, unitWtKg: 2 }), part({ sets: 100, unitWtKg: 1 }), part({ category: 'NUTS_BOLTS', unitWtKg: 50 })]);
  assert.equal(mixed.perSetKg, null);
  assert.equal(mixed.orderKg, 1300);
  const missing = gaTotals([part({ unitWtKg: null })]);
  assert.equal(missing.missingWt, 1);
});

test('finish is never defaulted to galvanised', () => {
  assert.match(finishText('HDG', null), /IS 4759/);
  assert.match(finishText('MS_BLACK', null), /MS black/);
  assert.match(finishText('PRIMER_PAINTED', 'red oxide + 2 coats'), /Painted: red oxide/);
  assert.match(finishText(null, null), /NOT SPECIFIED/);
});

test('statuses: draft, submitted, approved, comments', () => {
  assert.deepEqual([...APPROVAL_STATUSES], ['DRAFT', 'SUBMITTED', 'APPROVED', 'COMMENTS']);
  assert.match(APPROVAL_LABEL.SUBMITTED, /awaiting/);
});

function model(parts: GaPart[], arrangement: GaModel['arrangement']): GaModel {
  return {
    drawingNo: 'CB/CEE-000532/GA-HT011',
    revision: 'R1',
    date: '30-11-2026',
    title: 'GENERAL ARRANGEMENT – 11 KV on DP 11M Angular Position',
    company: 'Ceebuild Company Pvt. Ltd.',
    client: 'Lanarsy Infra Limited',
    projectRef: 'SBPDCL-RDSS',
    state: 'Bihar',
    poNumber: 'LIL/SBPDCL/RDSS/112',
    docketNo: 'CEE-000532',
    clientDrawingRef: 'EPC-PD-2023-HT-011',
    basis: 'order BOM',
    preparedBy: 'Test',
    checkedBy: null,
    approvedBy: null,
    finish: finishText('HDG', null),
    notes: ['Material IS 2062 E250A.'],
    arrangement,
    dtrOverall: null,
    parts,
    revNote: 'revised as per client comments – top channel 2200',
  };
}

test('PDF: A3 landscape with the approval stamp and a blank client approval box; parts continue on more sheets', async () => {
  const parts = [part({ mark: 'R01', member: 'TOP CHANNEL', section: 'ISMC 100X50', lengthMm: 2200, qtyPerSet: 2, sets: 3 }), part({ mark: 'R09', section: 'L75X75X6', lengthMm: 1832, qtyPerSet: 3, sets: 3 })];
  for (const a of ['POLE', 'DTR_FENCING', 'MEMBERS'] as const) {
    const bytes = await renderApprovalDrawingPdf(model(parts, a));
    const doc = await PDFDocument.load(bytes);
    assert.equal(doc.getPageCount(), 1);
    const { width, height } = doc.getPage(0).getSize();
    assert.ok(Math.abs(width - 420 * (72 / 25.4)) < 1 && Math.abs(height - 297 * (72 / 25.4)) < 1, 'A3 landscape');
    assert.match(doc.getTitle() ?? '', /submitted for approval/);
  }
  const many = Array.from({ length: 60 }, (_, i) => part({ mark: `CL-${i + 1}` }));
  assert.equal(sheetCount(60), 2);
  assert.equal(sheetCount(24), 1);
  const doc = await PDFDocument.load(await renderApprovalDrawingPdf(model(many, 'MEMBERS')));
  assert.equal(doc.getPageCount(), 2);
});
