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

import { groupFor, itemText } from '@/lib/wa/outboxRules';

test('one numbered message per item, tagged, with the person\'s pending items', () => {
  const t = itemText({ id: 12, body: 'Validate part drawings of WO-160', toNumber: '9163231208', toName: 'Tanmoy' }, [{ id: 9, body: 'Stock check WO-157\nmore' }, { id: 12, body: 'x' }], true);
  assert.equal(t, '#12 · @919163231208 (Tanmoy)\nValidate part drawings of WO-160\n\nPending with you (1):\n#9 Stock check WO-157\n\nReply to this message or with #12 when done.');
  assert.equal(groupFor('MACHINE_ISSUE', { factory: 'CEEBUILD FACTORY', office: 'CEEBUILD ORDERS' }, []), 'CEEBUILD FACTORY');
  assert.equal(groupFor('APPROVAL_LINK', { factory: 'CEEBUILD FACTORY', office: 'CEEBUILD ORDERS' }, []), 'CEEBUILD ORDERS');
  assert.equal(groupFor('VENDOR_NOTICE', { factory: 'F', office: 'O' }, ['VENDOR_NOTICE']), null);
});

import { parseRoute, replyTargets } from '@/lib/wa/outboxRules';
test('doer via coordinator tagged together; reminder; reply closes by #no', () => {
  const route = parseRoute('Abhijit:98300 11111 | Pandeyji:97480 22222');
  const t = itemText({ id: 7, body: 'Stock check WO-157', toNumber: null, toName: null }, [], true, { route, reminder: true });
  assert.match(t, /^Reminder – still open: #7 · @919830011111 \(Abhijit\) via @919748022222 \(Pandeyji\)/);
  assert.deepEqual(parseRoute('Souren: | Tanmoy:9163231208').map((p) => p.mobile), ['', '9163231208']);
  assert.deepEqual(replyTargets('done #7 and #12'), [7, 12]);
});

import { groupItemText, noRemindKinds } from '@/lib/wa/outboxRules';
import { EXEC_DEFAULTS } from '@/lib/orderExec/settings';
test('double messages: no outbox reminder for kinds that remind by themselves / have nothing to close; a group re-send says "Reminder"', () => {
  const none = noRemindKinds(EXEC_DEFAULTS.WA_NO_REMIND_KINDS);
  for (const k of ['SCRAP_VOICE', 'SCHEDULED_JOB', 'SYNC_FAILED', 'AI_GUARD', 'N8N', 'PENDING_INPUT', 'VENDOR_NOTICE', 'APPROVAL_LINK', 'APPROVAL_ESCALATION', 'CLIENT_DOCUMENT']) assert.ok(none.includes(k), k);
  for (const k of ['STOCK_CHECK', 'OFFCUT_CUT', 'DI_BILLING', 'FACTORY_CUT_REGISTER']) assert.ok(!none.includes(k), k); // work items: until closed / reply
  assert.deepEqual(noRemindKinds(''), ['SCRAP_VOICE']); // its own job sends it – never re-queued, whatever the setting
  assert.equal(groupItemText({ id: 5, body: ' DI 12 – bill it ' }, '', false), '#5\nDI 12 – bill it');
  assert.equal(groupItemText({ id: 5, body: 'DI 12' }, '@919000000001 (Souren)\n', true), 'Reminder – still open: #5\n@919000000001 (Souren)\nDI 12');
});
