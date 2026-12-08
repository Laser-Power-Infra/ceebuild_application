import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRequestType, payloadProblem, requestSummary } from '../src/lib/approvalRequests';

// Lanarsy 08-12-2026: bent clamps – the factory's sample blank length waits for HO approval before the batch.
test('FIRST_OFF_BLANK is an approval type that needs the order, mark and blank length', () => {
  assert.equal(isRequestType('FIRST_OFF_BLANK'), true);
  assert.equal(payloadProblem('FIRST_OFF_BLANK', { markNo: 'R14', blankMm: 452 }, null), 'The order is missing.');
  assert.match(String(payloadProblem('FIRST_OFF_BLANK', { markNo: 'R14' }, 2)), /blank length/);
  assert.equal(payloadProblem('FIRST_OFF_BLANK', { markNo: 'R14', blankMm: 452 }, 2), null);
});

test('FIRST_OFF_BLANK summary names the mark, the sample blank and the BOM length', () => {
  const s = requestSummary('FIRST_OFF_BLANK', { markNo: 'EPC-PD-2023-HT-010/R14', blankMm: 452, bomLengthMm: 437, sampleBy: 'Satya' });
  assert.match(s, /R14: first-off sample blank 452 mm \(BOM 437 mm\) by Satya/);
});
