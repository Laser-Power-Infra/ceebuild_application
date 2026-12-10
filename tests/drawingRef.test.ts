import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawingRefLabel, joinOurDrawingNos, offerDrawingText, ourDrawingNo } from '../src/lib/drawings/drawingRef';
import { annexureRows, drg, renderCallLetterPdf, type CallLetterData, type CallLetterLine } from '../src/lib/inspection/callLetter';

test('client drawing no. with ours in brackets (Puja 09-12-2026)', () => {
  assert.equal(drawingRefLabel('EPC-PD-2023-HT-011', 'CB/CEE-000532/PD-2'), 'EPC-PD-2023-HT-011 (CB/CEE-000532/PD-2)');
  assert.equal(drawingRefLabel('EPC-PD-2023-HT-011', null), 'EPC-PD-2023-HT-011', 'our drawing not made yet: client alone, never invented');
  assert.equal(drawingRefLabel(null, 'CB/CEE-000532/PD-2'), 'CB/CEE-000532/PD-2', 'client no. missing: ours alone');
  assert.equal(drawingRefLabel('  ', ''), '');
  assert.equal(drawingRefLabel('CB/X/PD-1', 'cb/x/pd-1'), 'CB/X/PD-1', 'same no. printed once');
  assert.equal(drawingRefLabel('A-1', 'CB/X/PD-1', '\n'), 'A-1\n(CB/X/PD-1)');
});

test('our drawing no. = production drawing no. + sheet', () => {
  assert.equal(ourDrawingNo('CB/CEE-000532/PD', '2'), 'CB/CEE-000532/PD-2');
  assert.equal(ourDrawingNo('CB/CEE-000532/PD', null), 'CB/CEE-000532/PD');
  assert.equal(ourDrawingNo('', '2'), null);
  assert.equal(joinOurDrawingNos(['CB/A/PD-1', null, 'CB/A/PD-2', 'cb/a/pd-1']), 'CB/A/PD-1, CB/A/PD-2');
  assert.equal(joinOurDrawingNos([null, '']), null);
});

test('offer line drawing text', () => {
  assert.equal(offerDrawingText('EPC-1 (CB/X/PD-1)'), 'Drg: EPC-1 (CB/X/PD-1)');
  assert.equal(offerDrawingText(''), null);
  assert.equal(offerDrawingText(null), null);
});

const line = (o: Partial<CallLetterLine>): CallLetterLine => ({
  drawingNo: 'EPC-PD-2023-HT-011',
  drawingRev: '01',
  markNo: 'HT-11',
  rmType: 'ANGLE',
  section: 'ISA 50x50x6',
  lengthMm: 1200,
  unitWtKg: 5.4,
  bomQty: 10,
  bomKg: 54,
  inspQty: 10,
  inspKg: 54,
  ...o,
});

test('inspection call annexure prints client drawing / rev with ours in brackets', async () => {
  assert.equal(drg(line({ ourDrawingNo: 'CB/CEE-000532/PD-2' })), 'EPC-PD-2023-HT-011 / R01 (CB/CEE-000532/PD-2)');
  assert.equal(drg(line({})), 'EPC-PD-2023-HT-011 / R01');
  assert.equal(drg(line({ drawingNo: null, drawingRev: null, ourDrawingNo: 'CB/CEE-000532/PD-2' })), 'CB/CEE-000532/PD-2');
  const d: CallLetterData = {
    callNo: 'CCPL/0001/2026-27',
    callDate: '2026-12-09',
    addresseeName: 'X',
    addresseeAddress: 'Y',
    poNo: 'PO-1',
    poDate: null,
    project: 'P',
    agency: null,
    inspectionDate: null,
    place: 'Works',
    contactPerson: null,
    contactMobile: null,
    planningNo: null,
    lines: [line({ ourDrawingNo: 'CB/CEE-000532/PD-2' }), line({ markNo: 'HT-12' })],
  };
  const { rows } = annexureRows(d);
  assert.equal(rows[0][3], 'EPC-PD-2023-HT-011 / R01 (CB/CEE-000532/PD-2)');
  assert.equal(rows[1][3], 'EPC-PD-2023-HT-011 / R01');
  const pdf = await renderCallLetterPdf(d);
  assert.ok(pdf.length > 1000);
});
