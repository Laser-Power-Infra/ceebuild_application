import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatNo, isWorkingDay, lccCandidates, messageText, newCandidates, parseNo, planResends, replyChain, replyNumber, resendDue,
  type FollowupRec, type FollowupType, type RegisterRow,
} from '../src/lib/waFollowup/core';

const type = (o: Partial<FollowupType> = {}): FollowupType => ({ key: 'T', label: 'T', instruction: 'i', resendMode: 'DAILY', resendEveryDays: 1, forwardTo: null, sourceTask: null, active: true, ...o });
const rec = (o: Partial<FollowupRec> = {}): FollowupRec => ({
  id: 1, no: 1, typeKey: 'T', subject: 's', body: 'b', status: 'WAITING', sentAt: new Date('2026-12-21T05:00:00Z'), createdAt: new Date('2026-12-21T05:00:00Z'),
  providerId: null, replyText: null, repliedAt: null, resendOf: null, supersededBy: null, refKey: null, ...o,
});

test('numbers are C-0001 style and parse back', () => {
  assert.equal(formatNo(1), 'C-0001');
  assert.equal(formatNo(12345), 'C-12345');
  assert.equal(parseNo('see C-0042 please'), 42);
  assert.equal(parseNo('no number'), null);
});

test('reply number is read only from the start of the text', () => {
  assert.deepEqual(replyNumber('C-0003 approved'), { no: 3, reply: 'approved' });
  assert.deepEqual(replyNumber('  c3: ok, forward to Tridip'), { no: 3, reply: 'ok, forward to Tridip' });
  assert.deepEqual(replyNumber('No. C-0010 hold'), { no: 10, reply: 'hold' });
  assert.equal(replyNumber('please check C-0003 today'), null);
  assert.equal(replyNumber('Cat 5 approved'), null);
});

test('a message carries its own number first and nothing else clubbed', () => {
  const t = messageText({ no: 7, subject: 'QAP Rev 3 pending', body: 'sent on 01-12-2026' });
  assert.ok(t.startsWith('No. C-0007\n'));
  assert.equal((t.match(/No\. C-/g) ?? []).length, 1);
  const r = messageText({ no: 9, subject: 'QAP Rev 3 pending', body: '', reminderOfNo: 7 });
  assert.ok(r.startsWith('No. C-0009\n'));
  assert.match(r, /earlier No\. C-0007/);
});

test('working days: Sunday and holidays are off', () => {
  assert.equal(isWorkingDay(new Date('2026-12-21T05:00:00Z'), ''), true); // Monday
  assert.equal(isWorkingDay(new Date('2026-12-20T05:00:00Z'), ''), false); // Sunday
  assert.equal(isWorkingDay(new Date('2026-12-22T05:00:00Z'), '2026-12-22'), false);
});

test('re-send rules by type', () => {
  const now = new Date('2026-12-22T05:30:00Z'); // Tue 11:00 IST
  const sentYesterday = rec();
  assert.equal(resendDue(sentYesterday, type({ resendMode: 'DAILY' }), now, ''), true);
  assert.equal(resendDue(sentYesterday, type({ resendMode: 'DAILY_WORKING' }), now, ''), true);
  assert.equal(resendDue(sentYesterday, type({ resendMode: 'DAILY_WORKING' }), now, '2026-12-22'), false, 'holiday');
  assert.equal(resendDue(sentYesterday, type({ resendMode: 'NEVER' }), now, ''), false);
  assert.equal(resendDue(sentYesterday, type({ resendMode: 'EVERY_N_DAYS', resendEveryDays: 3 }), now, ''), false);
  assert.equal(resendDue(sentYesterday, type({ resendMode: 'EVERY_N_DAYS', resendEveryDays: 1 }), now, ''), true);
  assert.equal(resendDue(rec({ sentAt: new Date('2026-12-22T01:00:00Z') }), type(), now, ''), false, 'sent today');
  assert.equal(resendDue(rec({ sentAt: null }), type(), now, ''), false, 'never sent');
  assert.equal(resendDue(rec({ status: 'REPLIED' }), type(), now, ''), false);
  assert.equal(resendDue(rec({ supersededBy: 5 }), type(), now, ''), false);
  assert.equal(resendDue(sentYesterday, type({ active: false }), now, ''), false);
});

test('planResends: one plan per waiting record, oldest number first, nothing for unknown types', () => {
  const now = new Date('2026-12-22T05:30:00Z');
  const types = new Map([['T', type()]]);
  const plans = planResends([rec({ id: 2, no: 5 }), rec({ id: 1, no: 3 }), rec({ id: 3, no: 4, typeKey: 'X' })], types, now, '');
  assert.deepEqual(plans.map((p) => p.oldNo), [3, 5]);
});

test('reply by number answers the whole re-send chain; older number gets the reply text', () => {
  const a = rec({ id: 1, no: 1, status: 'SUPERSEDED', supersededBy: 2 });
  const b = rec({ id: 2, no: 2, status: 'SUPERSEDED', supersededBy: 3, resendOf: 1 });
  const c = rec({ id: 3, no: 3, resendOf: 2 });
  const hit = replyChain([a, b, c], 'C-0001 approved by phone', null)!;
  assert.equal(hit.answered.id, 1);
  assert.deepEqual(hit.chain.map((r) => r.id), [1, 2, 3]);
  assert.equal(hit.reply, 'approved by phone');
});

test('reply by quoted message id when no number is written; unknown number = no match', () => {
  const a = rec({ id: 1, no: 1, providerId: 'WAID1' });
  assert.equal(replyChain([a], 'ok done', 'WAID1')!.answered.id, 1);
  assert.equal(replyChain([a], 'ok done', 'OTHER'), null);
  assert.equal(replyChain([a], 'C-0099 ok', null), null);
});

const reg = (o: Partial<RegisterRow>): RegisterRow => ({ id: 1, docType: 'QAP', docNo: 'CB/QAP/MSDSS/001', rev: '3', title: 'Quality Assurance Plan', status: 'Sent', dateSent: '2026-12-01', supersededById: null, ...o });

test('LCC candidates: one per pending register row, never combined; approved / superseded raise nothing', () => {
  const rows = [
    reg({ id: 1 }),
    reg({ id: 2, rev: '2', supersededById: 1 }),
    reg({ id: 3, docType: 'AD', docNo: 'CB/CEE-000523/AD-4P', rev: 'R0', title: 'Assembly drawing – 4-pole structure' }),
    reg({ id: 4, docType: 'AD', docNo: 'CB/CEE-000523/AD-8P', rev: 'R0', status: 'Approved' }),
    reg({ id: 5, docType: 'OTHER', docNo: 'X' }),
  ];
  const c = lccCandidates('42008150', rows);
  assert.equal(c.length, 2);
  assert.deepEqual(c.map((x) => x.refKey).sort(), ['approval_register:1', 'approval_register:3']);
  assert.ok(c.every((x) => x.typeKey === 'CLIENT_DOC_PENDING' && x.originTask === 'LCC QAP & extension follow-up'));
  assert.match(c[0].subject, /01-12-2026|QAP|Assembly/);
  assert.match(c.find((x) => x.refKey === 'approval_register:1')!.body, /01-12-2026/);
});

test('newCandidates skips items that already have a waiting record', () => {
  const c = lccCandidates('42008150', [reg({ id: 1 }), reg({ id: 3, docType: 'AD', docNo: 'AD-4P', rev: 'R0' })]);
  const fresh = newCandidates(c, [{ typeKey: 'CLIENT_DOC_PENDING', refKey: 'approval_register:1', status: 'WAITING' }]);
  assert.deepEqual(fresh.map((x) => x.refKey), ['approval_register:3']);
  // an answered / superseded record does not block a new one (the item is raised again if still pending)
  assert.equal(newCandidates(c, [{ typeKey: 'CLIENT_DOC_PENDING', refKey: 'approval_register:1', status: 'REPLIED' }]).length, 2);
});
