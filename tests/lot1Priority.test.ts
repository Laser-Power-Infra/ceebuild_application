import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchLot1 } from '../src/modules/maintenance/server/jobLot1Priority';

const bom = [
  { mark: 'EPC-PD-2023-HT-010/R09-1832', lengthMm: 1832 },
  { mark: 'EPC-PD-2023-HT-013/R09', lengthMm: 1832 },
  { mark: 'EPC-PD-2023-HT-007/R04-1476', lengthMm: 1476 },
  { mark: 'EPC-PD-2023-HT-007/R04-50', lengthMm: 50 },
  { mark: 'EPC-PD-2023-HT-023/EH1', lengthMm: 236 },
];

test('exact drawing/mark', () => assert.equal(matchLot1('EPC-PD-2023-HT-013', 'R09', 1832, bom).mark, 'EPC-PD-2023-HT-013/R09'));
test('suffix with length', () => assert.equal(matchLot1('EPC-PD-2023-HT-010', 'R09', 1832, bom).mark, 'EPC-PD-2023-HT-010/R09-1832'));
test('same mark, length decides', () => {
  assert.equal(matchLot1('EPC-PD-2023-HT-007', 'R04', 50, bom).mark, 'EPC-PD-2023-HT-007/R04-50');
  assert.equal(matchLot1('EPC-PD-2023-HT-007', 'R04', 1476, bom).mark, 'EPC-PD-2023-HT-007/R04-1476');
});
test('no mark: drawing + length', () => assert.equal(matchLot1('EPC-PD-2023-HT-023', '', 236, bom).mark, 'EPC-PD-2023-HT-023/EH1'));
test('not on BOM = null, never guessed', () => assert.equal(matchLot1('EPC-PD-2023-HT-099', 'R01', 100, bom).mark, null));
test('HT-007 does not catch HT-007A', () => assert.equal(matchLot1('EPC-PD-2023-HT-007A', 'R04', 50, bom).mark, null));
