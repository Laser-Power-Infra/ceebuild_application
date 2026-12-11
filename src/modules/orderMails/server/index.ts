import 'server-only';
import { prisma } from '@/lib/prisma';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { getMailThread, mailDbConfigured } from '@/lib/mailDb';
import { isMcText } from '@/lib/orders/mfgClearance';
import {
  addressesOf,
  categorize,
  domainOf,
  firstDateFromThreadId,
  gmailThreadIdFrom,
  gmailThreadLink,
  isClientDomain,
  isThreadCategory,
  threadFlag,
  type AwaitingFlag,
  type MatchReason,
  type OrderKeys,
  type ThreadCategory,
} from '@/lib/orders/mailThreads';

// Order -> Mail threads (Puja 01-12-2026). The matcher maps archive threads to open orders by PO no.,
// docket no., project (subject) and client domain; n8n posts threads to /api/n8n/order-mail-threads,
// scripts/map_order_mail_threads.ts runs it over the whole archive, and a pasted Gmail link adds one.

/** One mail-archive thread as n8n / the script hand it over (MySQL `threads` columns). */
export interface ArchiveThreadInput {
  threadId: string;
  subject?: string | null;
  /** Last message's sender ("Name <a@b>"). */
  sender?: string | null;
  to?: string | null;
  cc?: string | null;
  /** Last message date. */
  date?: string | Date | null;
  firstDate?: string | Date | null;
  msgCount?: number | null;
  /** Body / attachment names (for PO and docket no.); not stored. */
  text?: string | null;
  /** Attachment names (place / item words of a file name count like the subject's – rule 232); not stored. */
  fileNames?: string[] | null;
}

const DOMAIN_WINDOW_DAYS = 180;
// MC / ALIAS (order ref) / CONFIRMED (Mails to confirm) are as sure as a PO no. (rule 232, Puja 11-12-2026).
const STRONG = new Set(['PO', 'DOCKET', 'MC', 'ALIAS', 'CONFIRMED', 'MANUAL', 'SEED']);
const toDate = (v: unknown) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};
const clip = (s: string | null | undefined, n: number) => (s ? String(s).slice(0, n) : null);

/** Match keys of every open order (not cancelled / superseded), with the client domains learnt so far. */
export async function openOrderKeys(): Promise<OrderKeys[]> {
  const orders = await prisma.order.findMany({
    where: { cancelStatus: null },
    select: { id: true, poNumber: true, docketNo: true, project: true, poDate: true, contactEmail: true },
    orderBy: { id: 'asc' },
  });
  const mapped = await prisma.orderMailThread.findMany({
    where: { orderId: { in: orders.map((o) => o.id) }, removed: false },
    select: { orderId: true, participants: true, matchReason: true, source: true },
  });
  const domains = new Map<number, Set<string>>();
  for (const m of mapped) {
    const strong = (m.matchReason ?? '').split(',').some((r) => STRONG.has(r)) || m.source === 'MANUAL' || m.source === 'SEED';
    if (!strong) continue;
    const set = domains.get(m.orderId) ?? new Set<string>();
    for (const a of addressesOf(m.participants)) if (isClientDomain(domainOf(a))) set.add(domainOf(a));
    domains.set(m.orderId, set);
  }
  return orders.map((o) => {
    const set = domains.get(o.id) ?? new Set<string>();
    for (const a of addressesOf(o.contactEmail)) if (isClientDomain(domainOf(a))) set.add(domainOf(a));
    return {
      orderId: o.id,
      poNumber: o.poNumber,
      docketNo: o.docketNo,
      project: o.project,
      domains: [...set],
      since: new Date(o.poDate.getTime() - DOMAIN_WINDOW_DAYS * 86400_000),
    };
  });
}

function rowData(t: ArchiveThreadInput) {
  const participants = addressesOf(t.sender, t.to, t.cc);
  return {
    subject: clip(t.subject, 500),
    participants: participants.join(', ').slice(0, 4000) || null,
    lastDate: toDate(t.date),
    firstDate: toDate(t.firstDate) ?? firstDateFromThreadId(t.threadId),
    lastSender: clip(t.sender, 300),
    msgCount: t.msgCount == null ? null : Number(t.msgCount) || null,
    participantsList: participants,
  };
}

type UpsertResult = 'inserted' | 'updated' | 'removed';

/** Insert or refresh one order's thread. A thread removed by hand stays removed; a hand-set category stays. */
async function upsertOne(orderId: number, t: ArchiveThreadInput, reasons: string[], source: string, by: string | null, extra?: { category?: ThreadCategory; note?: string | null }): Promise<UpsertResult> {
  const d = rowData(t);
  const prev = await prisma.orderMailThread.findUnique({ where: { orderId_threadId: { orderId, threadId: t.threadId } } });
  if (prev?.removed && source !== 'MANUAL') return 'removed';
  const meta = {
    subject: d.subject ?? prev?.subject ?? null,
    participants: d.participants ?? prev?.participants ?? null,
    lastDate: d.lastDate ?? prev?.lastDate ?? null,
    firstDate: [d.firstDate, prev?.firstDate].filter((x): x is Date => !!x).sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
    lastSender: d.lastSender ?? prev?.lastSender ?? null,
    msgCount: d.msgCount ?? prev?.msgCount ?? null,
  };
  if (!prev) {
    // Rule 244: a new thread whose subject names an MC ("MC RC26Y-020 …") may bring a new MC – the MCs before it.
    const mcRel = isMcText(meta.subject) ? await import('@/modules/orders/server/mcRelease') : null;
    const mcBefore = mcRel ? await mcRel.mcSnapshot(orderId) : null;
    await prisma.orderMailThread.create({
      data: {
        orderId,
        threadId: t.threadId,
        ...meta,
        category: extra?.category ?? categorize(meta.subject, d.participantsList),
        categoryManual: !!extra?.category,
        source,
        matchReason: reasons.join(',') || null,
        note: extra?.note ?? null,
        createdByName: by,
      },
    });
    mcRel?.mcArrivedLater(orderId, mcBefore, by ?? 'Order mail threads', 'MC named in an order mail thread');
    return 'inserted';
  }
  const why = [...new Set([...(prev.matchReason ?? '').split(',').filter(Boolean), ...reasons])].join(',');
  await prisma.orderMailThread.update({
    where: { id: prev.id },
    data: {
      ...meta,
      matchReason: why || null,
      ...(prev.categoryManual ? {} : extra?.category ? { category: extra.category, categoryManual: true } : { category: categorize(meta.subject, d.participantsList) }),
      ...(extra?.note && !prev.note ? { note: extra.note } : {}),
      ...(source === 'MANUAL' && prev.removed ? { removed: false } : {}),
    },
  });
  return 'updated';
}

/** A thread known to belong to the order (seed lists, other modules): set with its category and note. */
export async function addKnownThread(orderId: number, t: ArchiveThreadInput, opts: { category?: ThreadCategory; note?: string | null; source?: string; by?: string | null } = {}) {
  return upsertOne(orderId, t, [opts.source ?? 'SEED'], opts.source ?? 'SEED', opts.by ?? null, { category: opts.category, note: opts.note });
}

export interface MapSummary {
  threads: number;
  matched: number;
  inserted: number;
  updated: number;
  keptRemoved: number;
  byOrder: Record<number, number>;
}

/** Insert or refresh one order's thread (rule 232 routing in sync.ts, the "Mails to confirm" list). */
export const upsertThreadRow = upsertOne;

/**
 * Map archive threads to orders and save them. With `orderId` every thread goes to that order (n8n
 * already knows the order); otherwise the threads are scored against the open orders (rule 232, sync.ts): one clear
 * order with its PO / MC / docket no. = linked, several orders or words only = "Mails to confirm".
 */
export async function mapThreads(inputs: ArchiveThreadInput[], opts: { source?: string; orderId?: number; by?: string | null } = {}): Promise<MapSummary> {
  const source = opts.source ?? 'AUTO';
  if (!opts.orderId) {
    const { routeThreads } = await import('./sync');
    return routeThreads(inputs, { source, by: opts.by ?? source });
  }
  if (!(await prisma.order.findUnique({ where: { id: opts.orderId }, select: { id: true } }))) throw new UserError('Order not found.');
  const sum: MapSummary = { threads: 0, matched: 0, inserted: 0, updated: 0, keptRemoved: 0, byOrder: {} };
  const added: string[] = [];
  for (const t of inputs) {
    const threadId = gmailThreadIdFrom(String(t?.threadId ?? ''));
    if (!threadId) continue;
    sum.threads++;
    sum.matched++;
    const r = await upsertOne(opts.orderId, { ...t, threadId }, ['N8N'], source, opts.by ?? null);
    if (r === 'removed') sum.keptRemoved++;
    else {
      sum[r]++;
      sum.byOrder[opts.orderId] = (sum.byOrder[opts.orderId] ?? 0) + 1;
      added.push(threadId);
    }
  }
  // Rule 232: the attachments of the order's threads are filed on its documents (background, never blocks n8n).
  if (added.length) {
    const orderId = opts.orderId;
    void import('./files')
      .then(({ fileThreadAttachments }) => fileThreadAttachments(orderId, added))
      .catch((e) => console.warn(`[order mails] files of order ${orderId}: ${(e as Error).message}`));
  }
  return sum;
}

// ---------- order page ----------

export interface OrderMailThreadRow {
  id: number;
  threadId: string;
  link: string;
  subject: string | null;
  participants: string[];
  firstDate: string | null;
  lastDate: string | null;
  lastSender: string | null;
  msgCount: number | null;
  category: string;
  categoryManual: boolean;
  source: string;
  matchReason: string | null;
  note: string | null;
  flag: AwaitingFlag | 'DONE' | null;
  removed: boolean;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function toRow(r: Awaited<ReturnType<typeof prisma.orderMailThread.findMany>>[number]): OrderMailThreadRow {
  return {
    id: r.id,
    threadId: r.threadId,
    link: gmailThreadLink(r.threadId),
    subject: r.subject,
    participants: addressesOf(r.participants),
    firstDate: iso(r.firstDate),
    lastDate: iso(r.lastDate),
    lastSender: r.lastSender,
    msgCount: r.msgCount,
    category: r.category,
    categoryManual: r.categoryManual,
    source: r.source,
    matchReason: r.matchReason,
    note: r.note,
    flag: threadFlag(r),
    removed: r.removed,
  };
}

/** The order's threads, newest mail first (removed ones only when asked). */
export async function listOrderMailThreads(orderId: number, includeRemoved = false): Promise<OrderMailThreadRow[]> {
  const rows = await prisma.orderMailThread.findMany({
    where: { orderId, ...(includeRemoved ? {} : { removed: false }) },
    orderBy: [{ lastDate: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
  });
  return rows.map(toRow);
}

async function log(id: number, field: string, oldValue: unknown, newValue: unknown, user: AuthUser) {
  await prisma.editLog.create({
    data: { tableName: 'order_mail_threads', recordId: id, fieldName: field, oldValue: oldValue == null ? null : String(oldValue).slice(0, 5000), newValue: newValue == null ? null : String(newValue).slice(0, 5000), ...auditUser(user) },
  });
}

/** Manual add: a pasted Gmail link (or thread id). Details come from the mail archive when it has the thread. */
export async function addThreadByLink(orderId: number, input: { link?: unknown; category?: unknown; note?: unknown }, user: AuthUser) {
  const threadId = gmailThreadIdFrom(String(input.link ?? ''));
  if (!threadId) throw new UserError('Paste a Gmail thread link (https://mail.google.com/mail/u/0/#all/<threadId>) or the thread id.');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
  if (!order) throw new UserError('Order not found.');
  let t: ArchiveThreadInput = { threadId };
  if (mailDbConfigured()) {
    const a = await getMailThread(threadId).catch(() => null);
    if (a) t = { threadId, subject: a.subject, sender: a.sender, date: a.date, msgCount: a.msgCount };
  }
  const category = isThreadCategory(input.category) ? input.category : undefined;
  const note = clip(String(input.note ?? '').trim(), 500) || null;
  await upsertOne(orderId, t, ['MANUAL'], 'MANUAL', user.name, { category, note });
  const row = await prisma.orderMailThread.findUniqueOrThrow({ where: { orderId_threadId: { orderId, threadId } } });
  await log(row.id, 'ADD', null, `${threadId} ${row.subject ?? ''}`, user);
  return { id: row.id, threadId, foundInArchive: !!t.subject };
}

/** Category / note / "no reply needed" / remove / restore on one thread. */
export async function updateOrderMailThread(id: number, input: { category?: unknown; note?: unknown; noReply?: unknown; removed?: unknown }, user: AuthUser) {
  const prev = await prisma.orderMailThread.findUnique({ where: { id } });
  if (!prev) throw new UserError('Thread not found.');
  const data: Record<string, unknown> = {};
  if (input.category !== undefined) {
    if (!isThreadCategory(input.category)) throw new UserError('Unknown category.');
    data.category = input.category;
    data.categoryManual = true;
    await log(id, 'category', prev.category, input.category, user);
  }
  if (input.note !== undefined) {
    data.note = clip(String(input.note ?? '').trim(), 500) || null;
    await log(id, 'note', prev.note, data.note, user);
  }
  if (input.noReply !== undefined) {
    data.noReplyAt = input.noReply ? new Date() : null;
    await log(id, 'no_reply_at', prev.noReplyAt?.toISOString() ?? null, data.noReplyAt ? (data.noReplyAt as Date).toISOString() : null, user);
  }
  if (input.removed !== undefined) {
    data.removed = !!input.removed;
    await log(id, 'removed', prev.removed, data.removed, user);
  }
  await prisma.orderMailThread.update({ where: { id }, data });
  return { id };
}

// ---------- for the home cockpit ----------

export interface AwaitingReplyThread extends OrderMailThreadRow {
  orderId: number;
  poNumber: string;
  client: string | null;
  /** Whole days since the last mail. */
  daysWaiting: number | null;
}

/** Open orders' threads whose last mail is not from us (and not marked "no reply needed"), oldest wait first. */
export async function awaitingReplyThreads(opts: { orderIds?: number[]; limit?: number } = {}): Promise<AwaitingReplyThread[]> {
  const rows = await prisma.orderMailThread.findMany({
    where: { removed: false, order: { cancelStatus: null }, ...(opts.orderIds ? { orderId: { in: opts.orderIds } } : {}) },
    include: { order: { select: { poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, docket: { select: { partyName: true } } } } },
  });
  const now = Date.now();
  return rows
    .map((r) => ({ r, row: toRow(r) }))
    .filter((x) => x.row.flag === 'OURS')
    .map(({ r, row }) => ({
      ...row,
      orderId: r.orderId,
      poNumber: r.order.poNumber,
      client: orderClientLabel(r.order),
      daysWaiting: r.lastDate ? Math.floor((now - r.lastDate.getTime()) / 86400_000) : null,
    }))
    .sort((a, b) => (b.daysWaiting ?? -1) - (a.daysWaiting ?? -1))
    .slice(0, opts.limit ?? 500);
}

/** Count of threads awaiting our reply per order (orderId -> count); orders with none are left out. */
export async function awaitingReplyCounts(orderIds?: number[]): Promise<Record<number, number>> {
  const out: Record<number, number> = {};
  for (const t of await awaitingReplyThreads({ orderIds })) out[t.orderId] = (out[t.orderId] ?? 0) + 1;
  return out;
}

export type { MatchReason, ThreadCategory };
