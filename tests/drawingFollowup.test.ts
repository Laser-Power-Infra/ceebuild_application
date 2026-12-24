import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DRAWING_FOLLOWUP_TEMPLATE,
  FOLLOWUP_ATTACH_MAX_BYTES,
  attachPlan,
  dueAt,
  followupDecision,
  followupIdOf,
  followupMail,
  holdBeforeSend,
  isDue,
  istDate,
  pendingDays,
  pickFollowupRecipients,
  sendTimeMinutes,
} from '../src/lib/drawingmap/drawingFollowup';

// IST = UTC + 5:30. 10:00 IST on 10-12-2026 = 04:30 UTC.
const ist = (d: string, hm: string) => new Date(Date.parse(`${d}T${hm}:00+05:30`));

test('send time: HH:MM in IST, default 10:00', () => {
  assert.equal(sendTimeMinutes('10:00'), 600);
  assert.equal(sendTimeMinutes('9:30'), 570);
  assert.equal(sendTimeMinutes('25:00'), 600);
  assert.equal(sendTimeMinutes(null), 600);
  assert.equal(dueAt('2026-12-10', '10:00').toISOString(), '2026-12-10T04:30:00.000Z');
  assert.equal(istDate(new Date('2026-12-10T19:00:00Z')), '2026-12-11'); // 00:30 IST next day
  // Rule 265 (Puja 18-12-2026): approved – missing drawings are asked for at once.
  assert.equal(DRAWING_FOLLOWUP_TEMPLATE.approved, true);
});

test('due every day at 10:00 IST, at most once a day, Sundays included', () => {
  const q = { status: 'QUEUED' as const, lastSentOn: '2026-12-09', queuedOn: '2026-12-10' };
  assert.equal(isDue(q, ist('2026-12-10', '09:59'), '10:00'), false);
  assert.equal(isDue(q, ist('2026-12-10', '10:00'), '10:00'), true);
  assert.equal(isDue(q, ist('2026-12-10', '18:00'), '10:00'), true);
  // Sent today: not again the same day.
  assert.equal(isDue({ ...q, lastSentOn: '2026-12-10' }, ist('2026-12-10', '18:00'), '10:00'), false);
  // 13-12-2026 is a Sunday: still sent (no no-mail-on-Sunday rule in the app).
  assert.equal(new Date('2026-12-13T00:00:00Z').getUTCDay(), 0);
  assert.equal(isDue({ ...q, lastSentOn: '2026-12-12' }, ist('2026-12-13', '10:05'), '10:00'), true);
  // Draft / held / closed rows are never picked up by n8n.
  for (const status of ['DRAFT', 'HELD', 'CLOSED', 'SENT'] as const) assert.equal(isDue({ ...q, status }, ist('2026-12-10', '11:00'), '10:00'), false);
  // Another send time from the settings.
  assert.equal(isDue(q, ist('2026-12-10', '10:00'), '11:30'), false);
  // Rule 265: the first mail (never sent) goes at once, whatever the time.
  assert.equal(isDue({ ...q, lastSentOn: null }, ist('2026-12-10', '08:00'), '10:00'), true);
});

test('daily decision: create, repeat daily, stop when received, hold', () => {
  const base = { autoSend: false, templateApproved: false, hasTo: true, today: '2026-12-10' };
  // Nothing missing.
  assert.deepEqual(followupDecision({ ...base, gaps: false, current: null }), { action: 'NONE', why: 'nothing missing' });
  assert.equal(followupDecision({ ...base, gaps: false, current: { status: 'SENT', lastSentOn: '2026-12-09', queuedOn: null } }).action, 'CLOSE');
  // Switch off (default) = Draft, "would send".
  assert.deepEqual(followupDecision({ ...base, gaps: true, current: null }), { action: 'CREATE', status: 'DRAFT', wouldSend: true });
  // Switch on but the text not approved = still Draft; on + approved + To = queued.
  assert.deepEqual(followupDecision({ ...base, autoSend: true, gaps: true, current: null }), { action: 'CREATE', status: 'DRAFT', wouldSend: true });
  assert.deepEqual(followupDecision({ ...base, autoSend: true, templateApproved: true, gaps: true, current: null }), { action: 'CREATE', status: 'QUEUED', wouldSend: false });
  assert.deepEqual(followupDecision({ ...base, autoSend: true, templateApproved: true, hasTo: false, gaps: true, current: null }), { action: 'CREATE', status: 'DRAFT', wouldSend: true });
  // Sent yesterday, still missing = queued again today (every day, no 2-day gap).
  assert.deepEqual(followupDecision({ ...base, autoSend: true, templateApproved: true, gaps: true, current: { status: 'SENT', lastSentOn: '2026-12-09', queuedOn: '2026-12-09' } }), { action: 'REFRESH', status: 'QUEUED', wouldSend: false });
  // Sent today = stays sent (once a day); queued today by hand = stays queued.
  assert.deepEqual(followupDecision({ ...base, gaps: true, current: { status: 'SENT', lastSentOn: '2026-12-10', queuedOn: '2026-12-10' } }), { action: 'REFRESH', status: 'SENT', wouldSend: false });
  assert.deepEqual(followupDecision({ ...base, gaps: true, current: { status: 'QUEUED', lastSentOn: null, queuedOn: '2026-12-10' } }), { action: 'REFRESH', status: 'QUEUED', wouldSend: false });
  // Queued yesterday by hand, switch off = Draft again today ("would send", Send per day).
  assert.deepEqual(followupDecision({ ...base, gaps: true, current: { status: 'QUEUED', lastSentOn: null, queuedOn: '2026-12-09' } }), { action: 'REFRESH', status: 'DRAFT', wouldSend: true });
  // Held by an Admin: nothing until resumed; closed + gaps again = a new row.
  assert.equal(followupDecision({ ...base, gaps: true, current: { status: 'HELD', lastSentOn: null, queuedOn: null } }).action, 'NONE');
  assert.equal(followupDecision({ ...base, gaps: true, current: { status: 'CLOSED', lastSentOn: '2026-12-01', queuedOn: null } }).action, 'CREATE');
});

test('recipients: the Laser sender of a Laser order, the client domain otherwise; never Ceebuild or the Cc', () => {
  const threads = [
    { category: 'Drawings', lastSender: 'Saurav Banerjee <saurav.banerjee@laserpowerinfra.com>', participants: 'puja.agarwal@laserpowerinfra.com, techsupport@laserpowerinfra.com, info@ceebuildcompany.com', lastDate: '2026-12-04T10:00:00Z' },
    { category: 'PO/Order', lastSender: 'purchase@laserpowerinfra.com', participants: 'purchase@laserpowerinfra.com, bdlaser.03@gmail.com', lastDate: '2026-11-20T10:00:00Z' },
    { category: 'Inspection', lastSender: 'qa@laserpowerinfra.com', participants: null, lastDate: '2026-12-08T10:00:00Z' },
  ];
  // Laser order: PO thread first, then the drawings thread; inspection threads ignored; Puja / techsupport are Cc.
  assert.deepEqual(pickFollowupRecipients({ laserOrder: true, threads }), { to: ['purchase@laserpowerinfra.com', 'saurav.banerjee@laserpowerinfra.com'], source: 'order mail thread (PO/Order)' });
  // Another client: laserpowerinfra.com is our side.
  const upcl = [{ category: 'PO/Order', lastSender: 'ee.store@upcl.org', participants: 'puja.agarwal@laserpowerinfra.com, ee.store@upcl.org, se.dist@upcl.org', lastDate: '2026-12-01T00:00:00Z' }];
  assert.deepEqual(pickFollowupRecipients({ laserOrder: false, threads: upcl }).to, ['ee.store@upcl.org', 'se.dist@upcl.org']);
  assert.deepEqual(pickFollowupRecipients({ laserOrder: false, threads }).to, []);
  // No thread: the PO contact e-mail.
  assert.deepEqual(pickFollowupRecipients({ laserOrder: false, threads: [], contactEmail: 'Buyer <buyer@client.in>' }), { to: ['buyer@client.in'], source: 'PO contact e-mail' });
  assert.deepEqual(pickFollowupRecipients({ laserOrder: false, threads: [], contactEmail: 'x@ceebuildcompany.com' }), { to: [], source: 'none' });
});

test('mail: [CB-DRG-<id>] tag, reminder count, pending since N days, no prices', () => {
  const a = followupMail({ id: 12, kind: 'NOT_AVAILABLE', poNumber: 'NC26Y-00008', client: 'UPCL', items: [{ drawingNo: null, item: '11 kV DP structure', marks: ['TOP-CHNL-11KV', 'BELTING-ANGLE'] }, { drawingNo: 'RDSS/ASSAM/22', item: null, marks: ['M1'] }], files: [], pendingSince: '2026-12-04', today: '2026-12-10', reminderNo: 3 });
  assert.equal(a.subject, '[CB-DRG-12] Reminder 2 – Approved drawings required to start production – PO NC26Y-00008');
  assert.match(a.body, /pending since 04-12-2026 \(6 days\)/);
  assert.match(a.body, /Approved drawing \/ GA for 11 kV DP structure – marks TOP-CHNL-11KV, BELTING-ANGLE/);
  assert.match(a.body, /Approved drawing RDSS\/ASSAM\/22 – marks M1/);
  assert.doesNotMatch(a.body, /\bRs\b|\brates?\b|\bprices?\b|₹/i);
  const b = followupMail({ id: 13, kind: 'TO_CONFIRM', poNumber: 'NC26Y-00008', client: null, items: [], files: [{ fileId: 5, fileName: 'GA 11KV DP.pdf', sizeBytes: 1000, marks: [] }], pendingSince: '2026-12-10', today: '2026-12-10', reminderNo: 1 });
  assert.equal(b.subject, '[CB-DRG-13] Please confirm drawing no. / revision – PO NC26Y-00008');
  assert.match(b.body, /pending since 10-12-2026 \(0 days\)/);
  assert.match(b.body, /1\. GA 11KV DP\.pdf/);
  assert.equal(followupIdOf('Re: [CB-DRG-13] Please confirm'), 13);
  assert.equal(followupIdOf('Re: something else'), null);
  assert.equal(pendingDays('2026-12-04', '2026-12-10'), 6);
});

test('attachments: up to 10 MB raw, the rest named only', () => {
  const mb = 1024 * 1024;
  const p = attachPlan([
    { fileId: 1, fileName: 'a.pdf', sizeBytes: 6 * mb, marks: [] },
    { fileId: 2, fileName: 'b.pdf', sizeBytes: 5 * mb, marks: [] },
    { fileId: 3, fileName: 'c.pdf', sizeBytes: 3 * mb, marks: [] },
    { fileId: 4, fileName: 'd.pdf', sizeBytes: null, marks: [] },
  ]);
  assert.deepEqual(p.attach.map((f) => f.fileId), [1, 3]);
  assert.deepEqual(p.named.map((f) => f.fileId), [2, 4]);
  assert.equal(FOLLOWUP_ATTACH_MAX_BYTES, 10 * mb);
});

test('before every reminder: a client reply since we asked, or a no-reminder client, holds it (Puja 24-12-2026)', () => {
  const base = { words: 'AKS Ventures Pvt. Limited PO/14(A) aks_cpl@yahoo.com', skip: 'LCC,Chelligada', laserOrder: false, since: '2026-12-10T06:00:00Z' };
  const m = (lastSender: string, lastDate: string) => ({ subject: 'Re: Revised Purchase Order', lastSender, lastDate });
  assert.equal(holdBeforeSend({ ...base, mails: [] }), null);
  assert.match(holdBeforeSend({ ...base, mails: [m('AKS VENTURES PVT. LTD <aks_cpl@yahoo.com>', '2026-12-17T06:26:22Z')] })!, /has replied .*17-12-2026/);
  // Before we asked, or our own mail: no reply.
  assert.equal(holdBeforeSend({ ...base, mails: [m('aks_cpl@yahoo.com', '2026-12-09T06:26:22Z'), m('Puja Agarwal <puja.agarwal@laserpowerinfra.com>', '2026-12-20T04:30:00Z'), m('Ceebuild Info <info@ceebuildcompany.com>', '2026-12-20T04:30:00Z')] }), null);
  // Laser order: a Laser colleague is the client (only the name in the archive too); for other clients our side.
  assert.ok(holdBeforeSend({ ...base, laserOrder: true, mails: [m('Sourav Datta', '2026-12-21T06:00:00Z')] }));
  assert.equal(holdBeforeSend({ ...base, mails: [m('x@laserpowerinfra.com', '2026-12-21T06:00:00Z')] }), null);
  assert.match(holdBeforeSend({ ...base, words: 'LCC Engineering Pvt Ltd 42008150', mails: [] })!, /No reminders to this client/);
  // A drawing the client has sent is never mailed by itself.
  assert.deepEqual(followupDecision({ gaps: true, current: { status: 'SENT', lastSentOn: '2026-12-23', queuedOn: null }, autoSend: true, templateApproved: true, hasTo: true, today: '2026-12-24', kind: 'TO_CONFIRM' }), { action: 'REFRESH', status: 'DRAFT', wouldSend: true });
});
