import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseReminderSettings,
  planReminders,
  resolveOwner,
  sendReminderPlan,
  sendTimeReached,
  type PlannedMessage,
  type ReminderLine,
} from '../src/lib/controls/pendingReminder';
import { DELIVERABLE_JOBS, planDelivery } from '../src/lib/scheduler/delivery';

const people = [
  { id: 1, name: 'Satya Nayak', mobile: '9800000001', whatsapp: null, email: 'satya@x.com' },
  { id: 2, name: 'Wasim Khan', mobile: null, whatsapp: '9800000002', email: null },
];
const users = [{ id: 7, name: 'Samrat', email: 'samrat@x.com', username: 'samrat' }];
const resolve = (o: string, c: string | null) => resolveOwner(o, c, people, users);
const line = (id: number, owner: string | null, created: string, extra: Partial<ReminderLine> = {}): ReminderLine => ({
  id,
  lineNo: id,
  title: `Input ${id}`,
  status: 'OPEN',
  ownerName: owner,
  ownerContact: null,
  dueDate: null,
  createdAt: `${created}T05:00:00.000Z`,
  lastReminderAt: null,
  ...extra,
});
const on = (extra: Record<string, string> = {}) => parseReminderSettings({ PENDING_REMIND_ENABLED: 'true', ...extra });
const today = '2026-12-10';
const link = () => 'https://app/home/pending-inputs?mine=1';

describe('pending inputs reminder – settings', () => {
  it('defaults: off, 10:00, 3 / 2 / 7 days, no manager', () => {
    const s = parseReminderSettings({});
    assert.equal(s.enabled, false);
    assert.equal(s.sendTime, '10:00');
    assert.deepEqual([s.minAgeDays, s.repeatDays, s.escalateDays], [3, 2, 7]);
    assert.equal(s.managerWhatsapp, '');
    assert.ok(s.whatsappOn && s.mailOn);
  });
  it('send time in IST', () => {
    assert.equal(sendTimeReached(new Date('2026-12-10T04:29:00Z'), '10:00'), false); // 09:59 IST
    assert.equal(sendTimeReached(new Date('2026-12-10T04:30:00Z'), '10:00'), true);
  });
  it('the job is in the single deliverable list (summary only when something was sent)', () => {
    assert.ok((DELIVERABLE_JOBS as readonly string[]).includes('pending-inputs-reminder'));
    const cfg = { autoSend: true, mailTo: ['puja@x.com'], whatsappTo: [] };
    assert.equal(planDelivery('pending-inputs-reminder', { skipped: 'PENDING_REMIND_ENABLED is off', sent: 0, outcomes: [] }, cfg).send, false);
    assert.equal(planDelivery('pending-inputs-reminder', { date: today, sent: 1, outcomes: [{}], text: 'x' }, cfg).send, true);
  });
});

describe('pending inputs reminder – owner mapping', () => {
  it('employee master first (WhatsApp before mobile), then user master, then the line contact', () => {
    assert.deepEqual(resolve('Satya', null), { key: 'person:1', name: 'Satya Nayak', phone: '9800000001', email: 'satya@x.com', source: 'employee master' });
    assert.equal(resolve('Wasim (GMD)', null).phone, '9800000002');
    assert.equal(resolve('Samrat', null).email, 'samrat@x.com');
    const o = resolve('Deepakji', 'deepak@y.com, 98 3000 0000');
    assert.equal(o.key, 'owner:deepakji');
    assert.equal(o.email, 'deepak@y.com');
    assert.equal(o.phone, '9830000000');
  });
});

describe('pending inputs reminder – plan', () => {
  const lines = [
    line(1, 'Satya', '2026-12-01'), // 9 days
    line(2, 'Satya Nayak', '2026-12-06'), // 4 days
    line(3, 'Satya', '2026-12-09'), // 1 day – too young
    line(4, 'Wasim', '2026-11-20', { lastReminderAt: '2026-12-09T05:00:00Z' }), // reminded yesterday
    line(5, 'Satya', '2026-11-01', { status: 'ANSWERED' }),
    line(6, null, '2026-11-01'),
    line(7, 'Satya', '2026-11-01', { dueDate: '2026-12-20' }), // due in the future
    line(8, 'Nobody', '2026-11-01'),
  ];
  it('one consolidated message per person, lines aged, young / answered / future-due left out', () => {
    const p = planReminders(lines, resolve, on(), today, link);
    const satya = p.messages.find((m) => m.key === 'person:1')!;
    assert.deepEqual(satya.lines.map((l) => l.id), [1, 2]);
    assert.deepEqual(satya.ownerNames.sort(), ['Satya', 'Satya Nayak']);
    assert.match(satya.text, /#1 Input 1 – open 9 days/);
    assert.match(satya.text, /pending-inputs\?mine=1/);
    assert.ok(!p.messages.some((m) => m.key === 'person:2'), 'Wasim reminded yesterday, repeat every 2 days');
    assert.deepEqual(p.skipped, [{ owner: 'Nobody', reason: 'no mobile / mail in the employee / user master' }]);
  });
  it('dedupe: a person already reminded today is skipped', () => {
    const p = planReminders(lines, resolve, on(), today, link, { sentToday: new Set(['person:1']) });
    assert.ok(!p.messages.some((m) => m.key === 'person:1'));
    assert.ok(p.skipped.some((x) => x.owner === 'Satya Nayak' && x.reason === 'already reminded today'));
  });
  it('Remind now for one owner ignores age / repeat, not the same-day dedupe', () => {
    const p = planReminders(lines, resolve, on(), today, link, { force: true, onlyOwnerKey: 'person:2' });
    assert.deepEqual(p.messages.map((m) => m.key), ['person:2']);
    const q = planReminders(lines, resolve, on(), today, link, { force: true, onlyOwnerKey: 'person:2', sentToday: new Set(['person:2']) });
    assert.equal(q.messages.length, 0);
  });
  it('escalation to the manager only when a number is set, lines open escalateDays+', () => {
    assert.ok(!planReminders(lines, resolve, on(), today, link).messages.some((m) => m.isManager));
    const p = planReminders(lines, resolve, on({ PENDING_REMIND_MANAGER_WHATSAPP: '91 98000 99999' }), today, link, { managerLink: 'L' });
    const m = p.messages.find((x) => x.isManager)!;
    assert.equal(m.phone, '919800099999');
    assert.deepEqual(m.lines.map((l) => l.id), [1, 4, 8]);
    assert.match(m.text, /open 7\+ days/);
    const again = planReminders(lines, resolve, on({ PENDING_REMIND_MANAGER_WHATSAPP: '9800099999' }), today, link, { managerLastSent: '2026-12-09' });
    assert.ok(!again.messages.some((x) => x.isManager));
  });
  it('channels: mail only', () => {
    const p = planReminders(lines, resolve, on({ PENDING_REMIND_CHANNELS: 'MAIL' }), today, link);
    const satya = p.messages.find((m) => m.key === 'person:1')!;
    assert.equal(satya.phone, null);
    assert.equal(satya.email, 'satya@x.com');
  });
});

describe('pending inputs reminder – sending (mocked)', () => {
  const plan = planReminders([line(1, 'Satya', '2026-12-01'), line(2, 'Wasim', '2026-12-01')], resolve, on(), today, link);
  it('sends WhatsApp + mail once per person, logs each, skips a claimed slot', async () => {
    const wa: string[][] = [];
    const mails: string[][] = [];
    const claimed = new Set<string>(['person:2']);
    const finished: { m: PlannedMessage; status: string }[] = [];
    const out = await sendReminderPlan(
      plan,
      {
        whatsapp: async (to) => (wa.push(to), { ok: true }),
        mail: async (to) => (mails.push(to), { ok: true }),
      },
      {
        claim: async (m) => (claimed.has(m.key) ? null : (claimed.add(m.key), 1)),
        finish: async (_id, m, status) => void finished.push({ m, status }),
      },
    );
    assert.deepEqual(wa, [['9800000001']]);
    assert.deepEqual(mails, [['satya@x.com']]);
    assert.deepEqual(out.map((o) => [o.key, o.status]), [
      ['person:1', 'SENT'],
      ['person:2', 'SKIPPED'],
    ]);
    assert.equal(finished.length, 1);
  });
  it('a failing channel is PARTLY_SENT, a thrown sender never escapes', async () => {
    const out = await sendReminderPlan(
      { messages: plan.messages.slice(0, 1), skipped: [] },
      { whatsapp: async () => { throw new Error('down'); }, mail: async () => ({ ok: true }) },
      { claim: async () => 1, finish: async () => undefined },
    );
    assert.equal(out[0].status, 'PARTLY_SENT');
    assert.match(out[0].detail, /WhatsApp failed: down/);
  });
});
