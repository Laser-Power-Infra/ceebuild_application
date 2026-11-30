import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiServiceStatus, serviceReason } from '../src/lib/ai/serviceStatus';

const d = (s: string) => new Date(s);
test('down when the latest readings failed for credits / cap', () => {
  const s = aiServiceStatus([
    { at: d('2026-11-27T10:00:00Z'), status: 'CONFIRMED', kind: 'PO' },
    { at: d('2026-11-27T10:22:00Z'), status: 'FAILED', error: 'Gemini error 402: Your prepayment credits are depleted.', kind: 'PO' },
    { at: d('2026-11-29T18:30:00Z'), status: 'FAILED', error: 'Gemini error 429: Your project has exceeded its monthly spending cap.', kind: 'ENQUIRY' },
  ]);
  assert.equal(s.down, true);
  assert.equal(s.since, '2026-11-27T10:22:00.000Z');
  assert.equal(s.reason, 'Gemini monthly spending cap reached (429)');
  assert.deepEqual(s.waiting, { po: 1, enquiry: 1 });
});
test('up again after a successful reading; a non-service failure is not "down"', () => {
  assert.equal(aiServiceStatus([
    { at: d('2026-11-27T10:22:00Z'), status: 'FAILED', error: 'Gemini error 402: credits are depleted', kind: 'PO' },
    { at: d('2026-11-28T10:00:00Z'), status: 'EXTRACTED', kind: 'PO' },
  ]).down, false);
  assert.equal(aiServiceStatus([{ at: d('2026-11-28T10:00:00Z'), status: 'FAILED', error: 'The answer was cut off', kind: 'PO' }]).down, false);
  assert.equal(serviceReason('Gemini error 402: Your prepayment credits are depleted'), 'Gemini prepaid credits used up (402)');
});
