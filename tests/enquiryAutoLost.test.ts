import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_LOST_DEFAULT_DAYS, autoLostDays, autoLostNote, autoLostPicks, isAutoLost } from '../src/lib/enquiry/autoLost';

const row = (id: number, x: Partial<Parameters<typeof autoLostPicks>[0][number]> = {}) => ({ id, status: 'CREATED', outcome: null, ordered: false, dueDate: null, receivedOn: null, ...x });

test('enquiry auto-lost: more than N days past due (else received); open ones only', () => {
  const today = '2026-12-06';
  const picks = autoLostPicks(
    [
      row(1, { dueDate: '2026-09-30' }), // 67 days
      row(2, { dueDate: '2026-11-06' }), // exactly 30 – stays
      row(3, { dueDate: '2026-11-05' }), // 31
      row(4, { dueDate: '2026-08-01', outcome: 'REGRET' }),
      row(5, { dueDate: '2026-08-01', ordered: true }),
      row(6, { dueDate: '2026-08-01', status: 'ORDER_REQUEST' }),
      row(7, { receivedOn: '2026-10-01' }), // no due date: received 66 days ago
      row(8, { status: 'BACKLOG', receivedOn: '2026-09-01' }),
      row(9), // no date at all
    ],
    today,
    30,
  );
  assert.deepEqual(picks.map((p) => p.id), [8, 1, 7, 3]);
  assert.equal(picks.find((p) => p.id === 7)!.basis, 'RECEIVED');
  assert.equal(picks.find((p) => p.id === 1)!.daysPast, 67);
  const note = autoLostNote(picks[1], 30, today);
  assert.ok(note.startsWith('Lost – no response (auto)'));
  assert.ok(note.includes('due 30-09-2026'));
  assert.ok(isAutoLost(note));
  assert.ok(!isAutoLost('Price higher – Puja 2026-12-01'));
});

test('enquiry auto-lost: a late offer waits its own full period', () => {
  const p = autoLostPicks([row(1, { dueDate: '2026-09-01', offerSentOn: '2026-11-20' }), row(2, { dueDate: '2026-09-01', offerSentOn: '2026-10-01' })], '2026-12-06', 30);
  assert.deepEqual(p.map((x) => [x.id, x.basis]), [[2, 'OFFER_SENT']]);
});

test('enquiry auto-lost days: setting, else the default', () => {
  assert.equal(autoLostDays(45), 45);
  assert.equal(autoLostDays(null), AUTO_LOST_DEFAULT_DAYS);
  assert.equal(autoLostDays(0), AUTO_LOST_DEFAULT_DAYS);
  assert.equal(autoLostDays('x'), AUTO_LOST_DEFAULT_DAYS);
});
