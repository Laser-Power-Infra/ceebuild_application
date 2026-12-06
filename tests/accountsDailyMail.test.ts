import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysSince, renderDailyMail } from '../src/lib/accounts/dailyMail';

test('one combined mail with every section, empty ones left out', () => {
  const m = renderDailyMail('2026-12-06', [
    { key: 'grn', title: 'Material received, bill not booked', action: 'Collect the bill and book it in Tally.', items: [{ date: '2026-12-01', title: 'Receipt R-12 · Aanchal · inv AS/123', detail: '4,980 kg', days: daysSince('2026-12-01', '2026-12-06') }] },
    { key: 'inv', title: 'Invoices not in Tally', action: 'Book them.', items: [] },
    { key: 'cash', title: 'Cash alert', action: 'Plan the payments.', items: [], summary: 'Week 3 below minimum cash' },
  ]);
  assert.equal(m.count, 2);
  assert.match(m.subject, /1 material received/);
  assert.doesNotMatch(m.subject, /invoices not in tally/i);
  assert.match(m.html, /Aanchal/);
  assert.match(m.text, /\(5 d\)/);
});

test('nothing pending', () => {
  assert.match(renderDailyMail('2026-12-06', []).subject, /nothing pending/);
});
