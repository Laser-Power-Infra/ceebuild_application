// Pending inputs – consolidated reminders per owner (r4, 03-12-2026). One WhatsApp and / or mail per
// responsible person listing all their open pending inputs with age and a link; escalation of old lines to a
// manager number. Settings live in admin_settings (PENDING_REMIND_*, seeded, enabled = false). Pure (tested):
// settings parsing, owner → contact mapping, the plan, and sending through injected senders / log store.

import { ownerMatches } from '@/lib/admin/people';

export interface ReminderSettings {
  enabled: boolean;
  /** 'HH:MM' IST – scheduled runs send at the first run at / after this time. */
  sendTime: string;
  minAgeDays: number;
  repeatDays: number;
  escalateDays: number;
  managerWhatsapp: string;
  managerEmail: string;
  whatsappOn: boolean;
  mailOn: boolean;
}

export const REMINDER_SETTING_DEFAULTS: Record<string, string> = {
  PENDING_REMIND_ENABLED: 'false',
  PENDING_REMIND_SEND_TIME: '10:00',
  PENDING_REMIND_MIN_AGE_DAYS: '3',
  PENDING_REMIND_REPEAT_DAYS: '2',
  PENDING_REMIND_ESCALATE_DAYS: '7',
  PENDING_REMIND_MANAGER_WHATSAPP: '',
  PENDING_REMIND_MANAGER_EMAIL: '',
  PENDING_REMIND_CHANNELS: 'WHATSAPP,MAIL',
};

const int = (v: unknown, d: number) => {
  const n = Number(String(v ?? '').trim());
  return String(v ?? '').trim() !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : d;
};

export const validSendTime = (v: string) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(v.trim());

export function parseReminderSettings(s: Record<string, string | undefined>): ReminderSettings {
  const g = (k: string) => s[k] ?? REMINDER_SETTING_DEFAULTS[k];
  const ch = String(g('PENDING_REMIND_CHANNELS')).toUpperCase();
  const t = String(g('PENDING_REMIND_SEND_TIME')).trim();
  return {
    enabled: /^(true|1|yes|on)$/i.test(String(g('PENDING_REMIND_ENABLED')).trim()),
    sendTime: validSendTime(t) ? t.padStart(5, '0') : '10:00',
    minAgeDays: int(g('PENDING_REMIND_MIN_AGE_DAYS'), 3),
    repeatDays: Math.max(1, int(g('PENDING_REMIND_REPEAT_DAYS'), 2)),
    escalateDays: Math.max(1, int(g('PENDING_REMIND_ESCALATE_DAYS'), 7)),
    managerWhatsapp: String(g('PENDING_REMIND_MANAGER_WHATSAPP') ?? '').replace(/[^\d+]/g, ''),
    managerEmail: /@/.test(String(g('PENDING_REMIND_MANAGER_EMAIL') ?? '')) ? String(g('PENDING_REMIND_MANAGER_EMAIL')).trim().toLowerCase() : '',
    whatsappOn: ch.includes('WHATSAPP'),
    mailOn: ch.includes('MAIL'),
  };
}

/** IST wall clock 'HH:MM' of a moment. */
export const istHm = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(11, 16);
export const istDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
export const sendTimeReached = (now: Date, sendTime: string) => istHm(now) >= sendTime.padStart(5, '0');

const days = (from: string, to: string) => Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86400000);

// ---------------------------------------------------------------- contacts

export interface ContactPerson {
  id: number;
  name: string;
  mobile: string | null;
  whatsapp: string | null;
  email: string | null;
}
export interface ContactUser {
  id: number;
  name: string;
  email: string | null;
  username: string;
}
export interface Contact {
  key: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: string;
}

const phoneOf = (v: string | null | undefined) => {
  const p = String(v ?? '').replace(/[^\d+]/g, '');
  return p.replace(/\D/g, '').length >= 10 ? p : null;
};
const mailOf = (v: string | null | undefined) => {
  const m = String(v ?? '').match(/[^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+/);
  return m ? m[0].toLowerCase() : null;
};

/**
 * Owner text → whom to remind: the employee master person (exact name first, then first-name match), its
 * WhatsApp / mobile / email; else the app user of that name (email); the line's own owner contact fills gaps.
 */
export function resolveOwner(ownerName: string, ownerContact: string | null, people: ContactPerson[], users: ContactUser[]): Contact {
  const low = ownerName.trim().toLowerCase();
  const person = people.find((p) => p.name.trim().toLowerCase() === low) ?? people.find((p) => ownerMatches(ownerName, p.name));
  const user = users.find((u) => u.name.trim().toLowerCase() === low) ?? users.find((u) => ownerMatches(ownerName, u.name));
  const phone = phoneOf(person?.whatsapp) ?? phoneOf(person?.mobile) ?? phoneOf(ownerContact);
  const email = mailOf(person?.email) ?? mailOf(user?.email) ?? mailOf(user?.username) ?? mailOf(ownerContact);
  if (person) return { key: `person:${person.id}`, name: person.name, phone, email, source: 'employee master' };
  if (user) return { key: `user:${user.id}`, name: user.name, phone, email, source: 'user master' };
  return { key: `owner:${low.replace(/\s+/g, ' ')}`, name: ownerName.trim(), phone, email, source: 'line contact' };
}

// ---------------------------------------------------------------- plan

export interface ReminderLine {
  id: number;
  lineNo: number;
  title: string;
  status: string;
  ownerName: string | null;
  ownerContact: string | null;
  dueDate: string | null;
  createdAt: string;
  lastReminderAt: string | null;
}
export interface PlannedLine {
  id: number;
  lineNo: number;
  title: string;
  ageDays: number;
  dueDate: string | null;
  escalate: boolean;
}
export interface PlannedMessage {
  key: string;
  name: string;
  ownerNames: string[];
  phone: string | null;
  email: string | null;
  isManager: boolean;
  lines: PlannedLine[];
  subject: string;
  text: string;
}
export interface ReminderPlan {
  messages: PlannedMessage[];
  skipped: { owner: string; reason: string }[];
}

export function reminderMessage(name: string, lines: PlannedLine[], link: string): string {
  const rows = lines.map((l) => `• #${l.lineNo} ${l.title} – open ${l.ageDays} day${l.ageDays === 1 ? '' : 's'}${l.dueDate ? `, due ${l.dueDate}` : ''}`);
  return [`Dear ${name}, ${lines.length} pending input${lines.length === 1 ? ' is' : 's are'} waiting for your reply:`, ...rows, '', `Please reply / attach in the app: ${link}`, '– Ceebuild Company (P) Ltd.'].join('\n');
}

export function escalationMessage(groups: { name: string; lines: PlannedLine[] }[], escalateDays: number, link: string): string {
  const rows = groups.flatMap((g) => [`${g.name}:`, ...g.lines.map((l) => `  • #${l.lineNo} ${l.title} – open ${l.ageDays} days`)]);
  return [`Escalation – pending inputs open ${escalateDays}+ days:`, ...rows, '', `Pending inputs: ${link}`, '– Ceebuild Company (P) Ltd.'].join('\n');
}

/**
 * Who gets a reminder today. A line counts when it is OPEN / RETURNED with an owner, not due in the future,
 * at least minAgeDays old. An owner is reminded when at least one counted line had no reminder for repeatDays
 * (or `force`, the admin's "Remind now"); the message lists all counted lines of the owner. Lines open
 * escalateDays+ go in one message to the manager (when a manager number / mail is set). `sentToday` = keys
 * already reminded today (dedupe). `onlyOwnerKey` = Remind now for one person.
 */
export function planReminders(
  lines: ReminderLine[],
  resolve: (ownerName: string, ownerContact: string | null) => Contact,
  s: ReminderSettings,
  today: string,
  link: (c: Contact) => string,
  opts: { sentToday?: Set<string>; force?: boolean; onlyOwnerKey?: string | null; managerLastSent?: string | null; managerLink?: string } = {},
): ReminderPlan {
  const sent = opts.sentToday ?? new Set<string>();
  const groups = new Map<string, { c: Contact; owners: Set<string>; lines: PlannedLine[]; due: boolean }>();
  const skipped: ReminderPlan['skipped'] = [];
  for (const l of [...lines].sort((a, b) => a.lineNo - b.lineNo)) {
    if (!(l.status === 'OPEN' || l.status === 'RETURNED') || !l.ownerName?.trim()) continue;
    if (l.dueDate && l.dueDate > today) continue;
    const age = days(l.createdAt, today);
    if (age < s.minAgeDays && !opts.force) continue;
    const c = resolve(l.ownerName, l.ownerContact);
    if (opts.onlyOwnerKey && c.key !== opts.onlyOwnerKey) continue;
    const g = groups.get(c.key) ?? { c, owners: new Set<string>(), lines: [], due: false };
    g.owners.add(l.ownerName.trim());
    g.lines.push({ id: l.id, lineNo: l.lineNo, title: l.title, ageDays: age, dueDate: l.dueDate, escalate: age >= s.escalateDays });
    if (!l.lastReminderAt || days(l.lastReminderAt, today) >= s.repeatDays) g.due = true;
    groups.set(c.key, g);
  }
  const messages: PlannedMessage[] = [];
  for (const g of groups.values()) {
    if (!g.due && !opts.force) continue;
    if (sent.has(g.c.key)) {
      skipped.push({ owner: g.c.name, reason: 'already reminded today' });
      continue;
    }
    const phone = s.whatsappOn ? g.c.phone : null;
    const email = s.mailOn ? g.c.email : null;
    if (!phone && !email) {
      skipped.push({ owner: g.c.name, reason: `no ${[s.whatsappOn && 'mobile', s.mailOn && 'mail'].filter(Boolean).join(' / ') || 'channel'} in the employee / user master` });
      continue;
    }
    messages.push({
      key: g.c.key,
      name: g.c.name,
      ownerNames: [...g.owners],
      phone,
      email,
      isManager: false,
      lines: g.lines,
      subject: `Ceebuild – ${g.lines.length} pending input(s) waiting for you`,
      text: reminderMessage(g.c.name, g.lines, link(g.c)),
    });
  }
  // Escalation (scheduled / full runs only): one message for all lines past escalateDays, every repeatDays.
  if (!opts.onlyOwnerKey && (s.managerWhatsapp || s.managerEmail)) {
    const esc = [...groups.values()].map((g) => ({ name: g.c.name, owners: [...g.owners], lines: g.lines.filter((l) => l.escalate) })).filter((g) => g.lines.length);
    const key = 'manager';
    const recent = opts.managerLastSent ? days(opts.managerLastSent, today) < s.repeatDays : false;
    if (esc.length && (sent.has(key) || recent)) skipped.push({ owner: 'Manager (escalation)', reason: sent.has(key) ? 'already escalated today' : `escalated less than ${s.repeatDays} day(s) ago` });
    else if (esc.length) {
      const all = esc.flatMap((g) => g.lines);
      messages.push({
        key,
        name: 'Manager (escalation)',
        ownerNames: esc.flatMap((g) => g.owners),
        phone: s.whatsappOn ? s.managerWhatsapp || null : null,
        email: s.mailOn ? s.managerEmail || null : null,
        isManager: true,
        lines: all,
        subject: `Ceebuild – escalation: ${all.length} pending input(s) open ${s.escalateDays}+ days`,
        text: escalationMessage(esc, s.escalateDays, opts.managerLink ?? ''),
      });
      if (!messages[messages.length - 1].phone && !messages[messages.length - 1].email) {
        messages.pop();
        skipped.push({ owner: 'Manager (escalation)', reason: 'manager channel switched off' });
      }
    }
  }
  return { messages, skipped };
}

// ---------------------------------------------------------------- send

export interface ReminderSenders {
  whatsapp(to: string[], text: string): Promise<{ ok: boolean; error?: string }>;
  mail(to: string[], subject: string, body: string): Promise<{ ok: boolean; error?: string }>;
}
export interface ReminderLogStore {
  /** Claim today's slot for this recipient (unique send_date + recipient_key). False = already claimed. */
  claim(m: PlannedMessage): Promise<number | null>;
  finish(id: number, m: PlannedMessage, status: string, detail: string): Promise<void>;
}
export interface SendOutcome {
  key: string;
  name: string;
  lines: number;
  status: string;
  detail: string;
}

/** Send each planned message once (claim first = dedupe across concurrent runs); never throws per message. */
export async function sendReminderPlan(plan: ReminderPlan, senders: ReminderSenders, store: ReminderLogStore): Promise<SendOutcome[]> {
  const out: SendOutcome[] = [];
  for (const m of plan.messages) {
    const id = await store.claim(m);
    if (id === null) {
      out.push({ key: m.key, name: m.name, lines: m.lines.length, status: 'SKIPPED', detail: 'already reminded today' });
      continue;
    }
    const parts: string[] = [];
    let ok = 0;
    let bad = 0;
    if (m.phone) {
      const r = await senders.whatsapp([m.phone], m.text).catch((e: Error) => ({ ok: false, error: e.message }));
      parts.push(r.ok ? `WhatsApp ${m.phone}` : `WhatsApp failed: ${r.error ?? ''}`);
      r.ok ? ok++ : bad++;
    }
    if (m.email) {
      const r = await senders.mail([m.email], m.subject, m.text).catch((e: Error) => ({ ok: false, error: e.message }));
      parts.push(r.ok ? `mail ${m.email}` : `mail failed: ${r.error ?? ''}`);
      r.ok ? ok++ : bad++;
    }
    const status = ok && !bad ? 'SENT' : ok ? 'PARTLY_SENT' : 'FAILED';
    const detail = parts.join('; ').slice(0, 1000);
    await store.finish(id, m, status, detail);
    out.push({ key: m.key, name: m.name, lines: m.lines.length, status, detail });
  }
  return out;
}

/** Summary text for the job's own delivery (to Puja when the job's auto-send is ON). */
export function reminderSummaryText(date: string, out: SendOutcome[], skipped: ReminderPlan['skipped']): string {
  return [
    `Pending-input reminders ${date}: ${out.filter((o) => o.status === 'SENT' || o.status === 'PARTLY_SENT').length} sent, ${out.filter((o) => o.status === 'FAILED').length} failed`,
    ...out.map((o) => `- ${o.name} (${o.lines} line(s)): ${o.status} – ${o.detail}`),
    ...(skipped.length ? ['Not reminded:', ...skipped.map((x) => `- ${x.owner}: ${x.reason}`)] : []),
  ].join('\n');
}
