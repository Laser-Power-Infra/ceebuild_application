import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combinedText, inStaffHours, planFlush } from '@/lib/wa/outboxRules';

const at = (iso: string) => new Date(iso); // UTC; IST = +5:30
const row = (id: number, to: string, body: string, urgent = false) => ({ id, kind: 'K', toNumber: to, toName: null, body, urgent });

test('staff hours: Mon–Sat 9–7 IST, not Sunday / holiday', () => {
  assert.equal(inStaffHours(at('2026-12-21T05:00:00Z'), ''), true); // Mon 10:30 IST
  assert.equal(inStaffHours(at('2026-12-20T05:00:00Z'), ''), false); // Sunday
  assert.equal(inStaffHours(at('2026-12-21T14:00:00Z'), ''), false); // Mon 19:30 IST
  assert.equal(inStaffHours(at('2026-12-21T05:00:00Z'), '2026-12-21'), false);
});

test('one message per person, earlier items added, held outside hours, never to self', () => {
  const rows = [row(1, '9000000001', 'A'), row(2, '+91 90000 00001', 'B'), row(3, '9674755238', 'C'), row(4, '9000000002', 'D'), row(5, '9000000002', 'Machine stopped', true)];
  const earlier = new Map([['9000000001', ['Old X']]]);
  const day = planFlush(rows, earlier, { now: at('2026-12-21T05:00:00Z'), holidays: '', fromNumbers: ['9674755238'], bossNumbers: [] });
  const send1 = day.find((d) => 'send' in d && d.to === '9000000001') as { text: string; send: unknown[] };
  assert.equal(send1.send.length, 2);
  assert.match(send1.text, /2 new item\(s\) \+ 1 still pending/);
  assert.match(send1.text, /Still pending from earlier:\n1\. Old X/);
  assert.ok(day.some((d) => 'block' in d && d.to === '9674755238'));
  const night = planFlush(rows, earlier, { now: at('2026-12-21T16:00:00Z'), holidays: '', fromNumbers: ['9674755238'], bossNumbers: ['9000000001'] });
  assert.ok(night.some((d) => 'send' in d && d.to === '9000000001')); // boss any time
  assert.ok(night.some((d) => 'hold' in d && d.to === '9000000002')); // staff waits
  const urgent = night.find((d) => 'send' in d && d.to === '9000000002') as { text: string };
  assert.equal(urgent.text, 'Machine stopped');
});

test('single new item with nothing earlier goes as it is', () => {
  assert.equal(combinedText([row(1, 'x', 'Only one')], []), 'Only one');
});
