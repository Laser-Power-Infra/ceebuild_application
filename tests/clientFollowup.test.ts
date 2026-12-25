import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysWaiting, followupText, isDue, itemsFromLines, mentionList, parseItems, type FollowupRow } from '../src/lib/orders/clientFollowup';

const items = parseItems([
  { key: 'a', text: '4P A–B spacing', askedOn: '2026-12-16', askedTo: 'Arun ji' },
  { key: 'b', text: '4P column height', askedOn: '2026-12-16' },
  { key: 'c', text: 'done one', askedOn: '2026-12-16', answeredOn: '2026-12-21' },
  { bad: 1 },
]);
const row: FollowupRow = { title: 'LCC PO 42008150', greeting: 'Arun ji', closingNote: 'On hold till confirmed.', items, intervalHours: 3, status: 'OPEN', lastSentAt: new Date('2026-12-21T00:06:00+05:30'), sendCount: 1 };

test('parseItems drops malformed rows', () => assert.equal(items.length, 3));

test('due every interval, not before', () => {
  assert.equal(isDue(row, new Date('2026-12-21T02:00:00+05:30')), false);
  assert.equal(isDue(row, new Date('2026-12-21T09:00:00+05:30')), true);
  assert.equal(isDue({ ...row, lastSentAt: new Date('2026-12-21T09:00:00+05:30') }, new Date('2026-12-21T12:00:00+05:30')), true);
  assert.equal(isDue({ ...row, lastSentAt: new Date('2026-12-21T09:00:00+05:30') }, new Date('2026-12-21T11:00:00+05:30')), false);
});

test('stops when held, closed or all answered', () => {
  const now = new Date('2026-12-21T12:00:00+05:30');
  assert.equal(isDue({ ...row, status: 'HELD' }, now), false);
  assert.equal(isDue({ ...row, items: items.map((i) => ({ ...i, answeredOn: '2026-12-21' })) }, now), false);
  assert.equal(followupText({ ...row, items: items.map((i) => ({ ...i, answeredOn: '2026-12-21' })) }, [], now), null);
});

test('text lists only pending points, numbered reminder, tags', () => {
  const t = followupText(row, ['917778947912'], new Date('2026-12-21T09:00:00+05:30'))!;
  assert.match(t, /Reminder 2 – LCC PO 42008150/);
  assert.match(t, /@917778947912/);
  assert.match(t, /\(a\) 4P A–B spacing/);
  assert.doesNotMatch(t, /done one/);
  assert.match(t, /5 days/);
  assert.match(t, /1 of 3 answered/);
  assert.match(t, /every 3 h/);
});

test('helpers', () => {
  assert.deepEqual(mentionList('7778947912, +91 98300 11111'), ['917778947912', '919830011111']);
  assert.equal(daysWaiting(items, new Date('2026-12-21T09:00:00+05:30')), 5);
  const it = itemsFromLines('(a) First\nSecond | 2026-12-18 | Mohan ji\n', '2026-12-16', 'Arun ji');
  assert.equal(it[0].text, 'First');
  assert.equal(it[0].askedTo, 'Arun ji');
  assert.equal(it[1].key, 'b');
  assert.equal(it[1].askedOn, '2026-12-18');
});

test('a client message after our last reminder stops the next one; ours, our people and reactions do not', async () => {
  const { clientReply } = await import('@/lib/orders/clientFollowup');
  const since = new Date('2026-12-24T05:00:00Z');
  const m = (o: Partial<{ fromMe: boolean; senderName: string; body: string; kind: string; at: string }>) => ({ fromMe: o.fromMe ?? false, senderName: o.senderName ?? 'Arun Parmar', body: o.body ?? 'ok', kind: o.kind ?? 'text', sentAt: new Date(o.at ?? '2026-12-24T07:00:00Z') });
  assert.equal(clientReply([m({ at: '2026-12-24T04:00:00Z' })], since, []), null);
  assert.equal(clientReply([m({ fromMe: true }), m({ kind: 'reaction' }), m({ senderName: 'Arpan Pal' })], since, ['Arpan Pal']), null);
  assert.equal(clientReply([m({ body: '5500 is right' }), m({ body: 'noted', at: '2026-12-24T08:00:00Z' })], since, ['Arpan Pal'])?.body, 'noted');
});
