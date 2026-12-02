import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { FOLLOWUP_CATEGORY_LABEL, isFollowUpCategory } from '@/lib/cockpit/followupCategory';
import { overdueReceivableGroups } from '@/lib/cockpit/integrations';
import type { FollowBase } from '@/modules/cockpit/server/extras';

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** Hand-added follow-ups (category + sub-type) as cockpit follow-up lines (key fu:<id>:<CATEGORY>). */
export async function manualFollowUps(): Promise<FollowBase[]> {
  const rows = await prisma.cockpitFollowupItem.findMany({ where: { status: 'OPEN', deletedAt: null }, orderBy: { id: 'asc' } }).catch(() => []);
  return rows.map((r) => ({
    key: `fu:${r.id}:${r.category}`,
    orderId: r.orderId,
    order: '–',
    who: r.who,
    whoType: r.subType || FOLLOWUP_CATEGORY_LABEL[r.category as keyof typeof FOLLOWUP_CATEGORY_LABEL] || r.category,
    what: r.what,
    sentOn: ymd(r.sentOn) ?? ymd(r.createdAt),
    email: r.email,
    phone: r.phone,
    threadUrl: null,
    href: r.orderId ? `/orders/${r.orderId}` : '/home',
  }));
}

/** Overdue receivables (Tally T10) as "Receivable payments" follow-ups (only when finance is loaded). */
export function receivableFollowUps(rows: Parameters<typeof overdueReceivableGroups>[0] | null | undefined): FollowBase[] {
  if (!rows) return [];
  return overdueReceivableGroups(rows).map((g) => ({
    key: `recvfu:${g.key}`,
    orderId: g.orderId,
    order: g.poNumber ?? '–',
    who: g.party,
    whoType: 'Receivable',
    what: `Payment of ${g.bills} overdue bill(s), up to ${g.maxOverdueDays} d overdue`,
    sentOn: g.oldestDue,
    email: null,
    phone: null,
    threadUrl: null,
    href: g.orderId ? `/finance/orders/${g.orderId}` : '/finance/receivables',
  }));
}

export async function addFollowUpItem(input: Record<string, unknown>, user: AuthUser) {
  const category = String(input.category ?? '');
  if (!isFollowUpCategory(category)) throw new UserError('Choose the category.');
  const who = String(input.who ?? '').trim().slice(0, 200);
  const what = String(input.what ?? '').trim().slice(0, 500);
  if (!who || !what) throw new UserError('Give who and what is awaited.');
  const sentOn = String(input.sentOn ?? '').trim();
  if (sentOn && !/^\d{4}-\d{2}-\d{2}$/.test(sentOn)) throw new UserError('Date as yyyy-mm-dd.');
  const orderId = Number(input.orderId);
  const r = await prisma.cockpitFollowupItem.create({
    data: {
      category,
      subType: String(input.subType ?? '').trim().slice(0, 60) || null,
      who,
      what,
      orderId: Number.isInteger(orderId) && orderId > 0 ? orderId : null,
      email: String(input.email ?? '').trim().slice(0, 200) || null,
      phone: String(input.phone ?? '').trim().slice(0, 40) || null,
      sentOn: sentOn ? new Date(`${sentOn}T00:00:00Z`) : null,
      createdByName: user.name,
    },
  });
  await prisma.editLog.create({ data: { tableName: 'cockpit_followup_items', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `${category}: ${who} – ${what}`, ...auditUser(user) } });
  return { id: r.id };
}

/** Close (received) – soft, the line stays in the table. */
export async function closeFollowUpItem(id: number, user: AuthUser) {
  const r = await prisma.cockpitFollowupItem.findUnique({ where: { id } });
  if (!r || r.status !== 'OPEN') throw new UserError('Follow-up not open.');
  await prisma.cockpitFollowupItem.update({ where: { id }, data: { status: 'DONE', closedByName: user.name, closedAt: new Date() } });
  await prisma.editLog.create({ data: { tableName: 'cockpit_followup_items', recordId: id, fieldName: 'status', oldValue: 'OPEN', newValue: 'DONE', ...auditUser(user) } });
}
