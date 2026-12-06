import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { getSettings } from '@/modules/admin/server/settings';
import { appSenders } from '@/modules/scheduler/server/deliver';
import {
  istDate,
  parseReminderSettings,
  planReminders,
  reminderSummaryText,
  resolveOwner,
  sendReminderPlan,
  sendTimeReached,
  type Contact,
  type ReminderLogStore,
  type ReminderSenders,
} from '@/lib/controls/pendingReminder';

/**
 * Pending inputs – consolidated reminder per owner (r4). Scheduler job `pending-inputs-reminder` (every 30 min;
 * sends at the first run at / after PENDING_REMIND_SEND_TIME while PENDING_REMIND_ENABLED) and the Admin's
 * "Remind now" (one owner) / "Run reminders now" (all due) on /home/pending-inputs. Sends go through the
 * scheduler's app senders (WhatsApp = sendWhatsApp, mail = ceebuild-send-mail; both blocked in tests). Every
 * send is a row in pending_input_reminder_sends (unique per recipient + day) and a REMINDER line on each line.
 */

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const base = () => (process.env.APP_BASE_URL || process.env.NEXTAUTH_URL || 'https://ceebuild.gmdalui.co.in').replace(/\/+$/, '');

async function loadResolver() {
  const [people, users] = await Promise.all([
    prisma.person.findMany({ where: { deletedAt: null, status: 'ACTIVE' }, select: { id: true, name: true, mobile: true, whatsapp: true, email: true }, orderBy: { id: 'asc' } }).catch(() => []),
    prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true, email: true, username: true }, orderBy: { id: 'asc' } }).catch(() => []),
  ]);
  return (owner: string, contact: string | null): Contact => resolveOwner(owner, contact, people, users);
}

function store(today: string, trigger: 'SCHEDULE' | 'MANUAL', by: string): ReminderLogStore {
  const sendDate = new Date(`${today}T00:00:00Z`);
  return {
    async claim(m) {
      try {
        const r = await prisma.pendingInputReminderSend.create({
          data: { sendDate, recipientKey: m.key, recipientName: m.name, ownerNames: m.ownerNames, isManager: m.isManager, toPhone: m.phone, toEmail: m.email, lineIds: m.lines.map((l) => l.id), lineCount: m.lines.length, triggerKind: trigger, byName: by },
        });
        return r.id;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
        throw e;
      }
    },
    async finish(id, m, status, detail) {
      await prisma.pendingInputReminderSend.update({ where: { id }, data: { status, detail } });
      if (m.isManager || status === 'FAILED') return;
      const ids = m.lines.map((l) => l.id);
      await prisma.pendingInput.updateMany({ where: { id: { in: ids } }, data: { reminderCount: { increment: 1 }, lastReminderAt: new Date() } });
      await prisma.pendingInputComment.createMany({ data: ids.map((inputId) => ({ inputId, kind: 'REMINDER', body: `Reminder to ${m.name} (${m.lines.length} line(s)): ${status} – ${detail}`.slice(0, 2000), byName: by })) });
    },
  };
}

export async function runPendingInputsReminder(
  opts: { trigger?: 'SCHEDULE' | 'MANUAL'; by?: string; ownerName?: string | null; now?: Date } = {},
  senders: ReminderSenders = appSenders,
) {
  const now = opts.now ?? new Date();
  const trigger = opts.trigger ?? 'SCHEDULE';
  const by = opts.by ?? 'Scheduler (automatic)';
  const today = istDate(now);
  const s = parseReminderSettings(await getSettings());
  if (trigger === 'SCHEDULE') {
    if (!s.enabled) return { date: today, skipped: 'PENDING_REMIND_ENABLED is off', sent: 0, outcomes: [], text: '' };
    if (!sendTimeReached(now, s.sendTime)) return { date: today, skipped: `before send time ${s.sendTime}`, sent: 0, outcomes: [], text: '' };
  }
  const resolve = await loadResolver();
  const rows = await prisma.pendingInput.findMany({ where: { deletedAt: null, status: { in: ['OPEN', 'RETURNED'] } } });
  const sentRows = await prisma.pendingInputReminderSend.findMany({ where: { sendDate: new Date(`${today}T00:00:00Z`) }, select: { recipientKey: true } });
  const lastMgr = await prisma.pendingInputReminderSend.findFirst({ where: { isManager: true, status: { in: ['SENT', 'PARTLY_SENT'] } }, orderBy: { sendDate: 'desc' }, select: { sendDate: true } });
  const onlyOwnerKey = opts.ownerName ? resolve(opts.ownerName, rows.find((r) => r.ownerName === opts.ownerName)?.ownerContact ?? null).key : null;
  const plan = planReminders(
    rows.map((p) => ({ id: p.id, lineNo: p.lineNo, title: p.title, status: p.status, ownerName: p.ownerName, ownerContact: p.ownerContact, dueDate: ymd(p.dueDate), createdAt: p.createdAt.toISOString(), lastReminderAt: p.lastReminderAt?.toISOString() ?? null })),
    resolve,
    s,
    today,
    () => `${base()}/home/pending-inputs?mine=1`,
    { sentToday: new Set(sentRows.map((r) => r.recipientKey)), force: !!onlyOwnerKey, onlyOwnerKey, managerLastSent: ymd(lastMgr?.sendDate ?? null), managerLink: `${base()}/home/pending-inputs?status=OPEN` },
  );
  const outcomes = await sendReminderPlan(plan, senders, store(today, trigger, by));
  const sent = outcomes.filter((o) => o.status === 'SENT' || o.status === 'PARTLY_SENT').length;
  return { date: today, sent, outcomes, skippedOwners: plan.skipped, text: outcomes.length ? reminderSummaryText(today, outcomes, plan.skipped) : '' };
}

/** Admin buttons on the page: one owner ("Remind now") or every due owner. */
export async function remindNow(ownerName: string | null, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can send reminders.');
  const r = await runPendingInputsReminder({ trigger: 'MANUAL', by: user.name, ownerName: ownerName?.trim() || null });
  const parts = [...r.outcomes.map((o) => `${o.name}: ${o.status}${o.detail ? ` (${o.detail})` : ''}`), ...(r.skippedOwners ?? []).map((x) => `${x.owner}: not sent – ${x.reason}`)];
  return parts.join('; ') || (ownerName ? `Nothing to remind for ${ownerName}.` : 'No reminder due.');
}

/** Last successful reminder per owner text (for the page). */
export async function lastRemindedByOwner(): Promise<Record<string, { at: string; status: string; detail: string | null }>> {
  const rows = await prisma.pendingInputReminderSend
    .findMany({ where: { isManager: false, status: { in: ['SENT', 'PARTLY_SENT', 'FAILED'] } }, orderBy: { createdAt: 'desc' }, take: 500 })
    .catch(() => []);
  const out: Record<string, { at: string; status: string; detail: string | null }> = {};
  for (const r of rows) for (const o of r.ownerNames) if (!out[o]) out[o] = { at: r.createdAt.toISOString(), status: r.status, detail: r.detail };
  return out;
}
