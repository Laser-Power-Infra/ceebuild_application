import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A1375, GI_NOTE, rows1375, rowsFor, YARD_1612, inFamily } from '../src/lib/stores/aanchal1375';
import { receiptWtCheck } from '../src/lib/stores/inward';
import { cutPieceUse } from '../src/lib/factory/readyParts';

const line = (lineId: number, barLengthMm: number, orderedBars: number, receivedBars: number) => ({ lineId, indentNo: 'IND-2-4', sectionKey: 'ISA50X50X6', barLengthMm, orderedBars, receivedBars });
const lines = [line(402, 4480, 98, 92), line(401, 4600, 163, 41), line(400, 4700, 126, 103), line(404, 5220, 145, 0), line(403, 5830, 65, 0)];

test('invoice 1375: four measured rows on their own lines, kg within the weight check, total = invoice', () => {
  assert.deepEqual(rows1375(lines).map((r) => [r.lineId, r.nos, r.wtKg]), [[402, 6, 120], [401, 104, 2100], [400, 23, 470], [404, 133, 3050]]);
  for (const r of A1375.rows) assert.equal(receiptWtCheck({ actualKg: r.kg, lengthMm: r.measured, nos: r.nos, kgPerM: 4.5, limitPct: 25, label: 'x' }).ok, true);
  assert.equal(A1375.rows.reduce((t, r) => t + r.kg, 0) + A1375.waiting.kg, 7090);
  assert.equal(A1375.slip.loadedKg - A1375.slip.emptyKg, A1375.slip.netKg);
});
test('already received = stopped, never entered twice', () => {
  assert.throws(() => rows1375(lines.map((l) => (l.lineId === 404 ? { ...l, receivedBars: 133 } : l))), /only 12 bar/);
});
test('yard answers: rows must add up; galvanised pieces with holes go only to their own mark', () => {
  const c = YARD_1612.find((a) => a.family === 'C75X40' && a.lengthMm === 1490)!;
  const r = (id: number, pcs: number) => ({ id, sectionKey: '75X40', label: '75X40', lengthMm: 1490, pcs });
  assert.equal(rowsFor(c, [r(1, 30), r(2, 99), r(3, 1)]).rows.length, 3);
  assert.match(rowsFor(c, [r(1, 30)]).why!, /stock 30 pcs, asked 130/);
  assert.equal(inFamily('F75X6', '75X75X6'), false);
  assert.equal(inFamily('A75X75X6', 'L75X75X6', 'Angle 75x75x6'), true);
  assert.equal(cutPieceUse(GI_NOTE), 'SAME_MARK');
});
