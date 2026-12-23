import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stampMarkOf } from '../src/lib/fabdrawing/partAssembly';
import { partStages } from '../src/lib/fabdrawing/stageTable';

const s = (mark: string, drawingNo: string) => stampMarkOf({ mark, ref: { drawingNo } });

test('stamp = full BOM mark, drawing no. / code (Puja 19-12-2026)', () => {
  assert.equal(s('R08', 'CB/CEE-000532/PD/P-EPC-PD-2023-HT-014/R08'), 'EPC-PD-2023-HT-014/R08');
  assert.equal(s('R09', 'CB/CEE-000532/PD/P-EPC-PD-2023-HT-010/R09-2344'), 'EPC-PD-2023-HT-010/R09-2344');
  assert.equal(s('EPC-PD-2023-HT-014/R08', 'CB/CEE-000532/PD/P-EPC-PD-2023-HT-014/R08'), 'EPC-PD-2023-HT-014/R08');
});

test('a mark without a drawing no. in front, or another code, is left as it is', () => {
  assert.equal(s('4P-45', 'CB/CEE-000523/PD/P-4P-45'), '4P-45');
  assert.equal(s('R0', 'CB/CEE-000532/PD/P-EPC-PD-2023-HT-014/R08'), 'R0');
  assert.equal(s('SC-1', 'CB/T/P-SC1'), 'SC-1');
  assert.equal(stampMarkOf({ mark: 'R08' }), 'R08');
});

test('the marking stage says the stamped mark', () => {
  const st = partStages({ mark: 'R08', stampMark: 'EPC-PD-2023-HT-014/R08', section: 'L50X50X6', lengthMm: 2344 });
  assert.match(st.find((x) => x.key === 'MARK')!.todo, /Hard-stamp EPC-PD-2023-HT-014\/R08 on face A/);
});
