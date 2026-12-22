import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { shortPattern, stagePlanPdf, wrapCell } from '../src/lib/factory/stagePlanPdf';

test('daily plan PDF: pattern in short form', () => {
  assert.equal(shortPattern('263 × (1476+1476+1476+1476)'), '263 bars: 4x1476');
  assert.equal(shortPattern('22 × (1737+1737+1737) · 1 × (1737)'), '22 bars: 3x1737; 1 bar: 1x1737');
});

test('daily plan PDF: a long mark no. is wrapped, never cut', async () => {
  const f = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  const mark = 'PIL-RDSS-11KV-LINE 9/8 MTR PSC-001/938';
  const lines = wrapCell(mark, f, 8, 70);
  assert.ok(lines.length > 1);
  assert.equal(lines.join('').replace(/ /g, ''), mark.replace(/ /g, ''));
  for (const l of lines) assert.ok(f.widthOfTextAtSize(l, 8) <= 70);
});

test('daily plan PDF is written', async () => {
  const line = (markNo: string, cutLengthMm: number, balance: number) => ({ order: 'WO-2', markNo, cutLengthMm, planned: balance, cut: 0, balance });
  const card = { cardNo: 'PC-261223-006', planNo: 'DP-261223-1', cardDate: '2026-12-23', approved: true, pattern: '22 × (1737+1737+1737) · 1 × (1737)', barsPlanned: 23, barsLeft: 23, balancePcs: 67, lines: [line('EPC-PD-2023-HT-025/910', 1737, 58), line('PIL-RDSS-11KV-LINE 9/8 MTR PSC-001/938', 1737, 9)] };
  const bytes = await stagePlanPdf([{ sectionKey: 'ISA50X50X6', section: 'Angle 50x50x6', barsLeft: 23, balancePcs: 67, bars: [{ barLengthMm: 5240, barType: 'New bar', cards: [card], barsLeft: 23, balancePcs: 67 }] }], [{ stage: 'Bending', lines: [{ order: 'WO-2', markNo: 'EPC-PD-2023-HT-010/R09-2344', cutLengthMm: 2344, section: 'Angle 50x50x6', ready: 5, balance: 84, cardNo: 'PC-261223-001' }] }], '23-12-2026');
  assert.ok(bytes.length > 1000);
  if (process.env.PDF_OUT) writeFileSync(process.env.PDF_OUT, bytes);
});
