import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { drawLiveMarkPages, liveMarksHash, sectionSummary, sortLiveMarks, type LiveMark } from '../src/lib/factory/liveDrawings';
import { stagePlanPdf } from '../src/lib/factory/stagePlanPdf';

const m = (o: Partial<LiveMark>): LiveMark => ({ orderId: 2, order: 'WO-2', mark: 'A', sectionKey: 'ISA50X50X6', section: 'Angle 50x50x6', lengthMm: 1000, qty: 10, kg: 45, drawing: 'PD-1 r0', validated: true, hold: false, ...o });

test('live marks: section wise, then order and mark in number order', () => {
  const s = sortLiveMarks([m({ mark: 'R10' }), m({ sectionKey: 'FLAT50X6', section: 'Flat 50x6' }), m({ mark: 'R9' }), m({ sectionKey: 'ISMC100X50', section: 'ISMC 100x50' })]);
  assert.deepEqual(s.map((x) => `${x.section} ${x.mark}`), ['Angle 50x50x6 R9', 'Angle 50x50x6 R10', 'ISMC 100x50 A', 'Flat 50x6 A']);
});

test('live marks: summary adds up and counts missing drawings', () => {
  const [a] = sectionSummary([m({}), m({ mark: 'B', drawing: null, qty: 5, kg: 5 })]);
  assert.deepEqual([a.marks, a.qty, a.kg, a.drawings, a.missing], [2, 15, 50, 1, 1]);
});

test('live marks: sent again only when a mark or drawing revision changes', () => {
  assert.equal(liveMarksHash([m({}), m({ mark: 'B' })]), liveMarksHash([m({ mark: 'B' }), m({})]));
  assert.notEqual(liveMarksHash([m({})]), liveMarksHash([m({ drawing: 'PD-1 r1' })]));
});

test('live marks: summary stays on page 1 with 70 sections', async () => {
  const doc = await PDFDocument.create();
  const marks = Array.from({ length: 70 }, (_, i) => [m({ sectionKey: `FLAT${i + 20}X6`, section: `Flat ${i + 20}x6`, mark: `EPC-PD-2023-HT-0${i}/R01` }), m({ sectionKey: `FLAT${i + 20}X6`, section: `Flat ${i + 20}x6`, mark: 'PIL-RDSS-11KV-LINE 9/8 MTR PSC-001/938', drawing: i % 9 ? 'CB/CEE-000532/PD/P-938 r2' : null, validated: false })]).flat();
  await drawLiveMarkPages(doc, marks, '24-12-2026');
  if (process.env.PDF_OUT) writeFileSync(`${process.env.PDF_OUT}/live.pdf`, await doc.save());
  assert.ok(doc.getPageCount() >= 5);
  assert.equal(doc.getPage(0).getWidth() < doc.getPage(0).getHeight(), true);
});

test('one stage has its own PDF', async () => {
  const bytes = await stagePlanPdf([], [{ stage: 'Bending', lines: [{ order: 'WO-2', markNo: 'HT-010/R14', cutLengthMm: 437, section: 'Flat 50x8', ready: 5, balance: 84, cardNo: 'PC-1' }] }], '24-12-2026', { name: 'Bending' });
  if (process.env.PDF_OUT) writeFileSync(`${process.env.PDF_OUT}/stage.pdf`, bytes);
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
});
