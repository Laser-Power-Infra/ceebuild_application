import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { sendWhatsAppMention } from '@/lib/whatsapp';
import { inStaffHours } from '@/lib/wa/outboxRules';
import { clientReply, followupText, type GroupMsg, isDue, itemsFromLines, mentionList, parseItems, pendingItems, type FollowupItem } from '@/lib/orders/clientFollowup';
import { groupJid } from '@/modules/factory/server/stagePlanWa';

// Client query follow-ups (Puja 21-12-2026, LCC PO 42008150 "hr 3 ghante ka followup" – "create within app"): the app's
// WhatsApp number (AI Team, Evolution instance) re-sends the points still pending to the client's group every
// interval_hours, 9–19 Mon–Sat, not on company holidays, until every point is marked answered. Job
// 'client-query-followup' (hourly tick); auto_send OFF on the job = "would send" only. Every change in edit_logs.

const T = 'client_query_followups';
type Row = Awaited<ReturnType<typeof prisma.clientQueryFollowup.findFirstOrThrow>>;

const view = (r: Row, orders: Map<number, string>) => ({
  id: r.id,
  orderId: r.orderId,
  po: r.orderId ? orders.get(r.orderId) ?? null : null,
  title: r.title,
  groupName: r.groupName,
  mentionNumbers: r.mentionNumbers ?? '',
  greeting: r.greeting ?? '',
  closingNote: r.closingNote ?? '',
  items: parseItems(r.items),
  intervalHours: r.intervalHours,
  status: r.status,
  holdReason: r.holdReason,
  closedReason: r.closedReason,
  lastSentAt: r.lastSentAt?.toISOString() ?? null,
  sendCount: r.sendCount,
  lastResult: r.lastResult,
  preview: followupText({ ...r, items: parseItems(r.items) }, mentionList(r.mentionNumbers), new Date()),
  nextDue: r.status === 'OPEN' && pendingItems(parseItems(r.items)).length ? (r.lastSentAt ? new Date(r.lastSentAt.getTime() + r.intervalHours * 3600_000).toISOString() : 'next run') : null,
});

export async function listClientFollowups(opts: { all?: boolean; orderId?: number } = {}) {
  const rows = await prisma.clientQueryFollowup.findMany({
    where: { ...(opts.all ? {} : { status: { in: ['OPEN', 'HELD'] } }), ...(opts.orderId ? { orderId: opts.orderId } : {}) },
    orderBy: [{ status: 'desc' }, { id: 'desc' }],
  });
  const ids = [...new Set(rows.map((r) => r.orderId).filter((x): x is number => !!x))];
  const orders = new Map((await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, poNumber: true } })).map((o) => [o.id, o.poNumber]));
  const job = await prisma.scheduledJob.findUnique({ where: { jobKey: 'client-query-followup' }, select: { enabled: true, autoSend: true, lastRunAt: true, lastResult: true } });
  return { rows: rows.map((r) => view(r, orders)), job: job ? { ...job, lastRunAt: job.lastRunAt?.toISOString() ?? null } : null };
}

async function log(id: number, field: string, oldValue: string | null, newValue: string | null, u: AuthUser | null) {
  await prisma.editLog
    .create({ data: { tableName: T, recordId: id, fieldName: field, oldValue: oldValue?.slice(0, 2000) ?? null, newValue: newValue?.slice(0, 2000) ?? null, ...(u ? auditUser(u) : { userId: null, userName: 'system:client-followup' }) } })
    .catch(() => undefined);
}

const get = async (id: number) => {
  const r = await prisma.clientQueryFollowup.findUnique({ where: { id } });
  if (!r) throw new UserError('Follow-up not found.');
  return r;
};
const str = (v: unknown, max = 2000) => String(v ?? '').trim().slice(0, max);

export async function createClientFollowup(input: Record<string, unknown>, u: AuthUser) {
  const title = str(input.title, 200);
  const groupName = str(input.groupName, 200);
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const items = itemsFromLines(str(input.items, 8000), str(input.askedOn, 10) || today, str(input.askedTo, 200));
  if (!title) throw new UserError('Give the follow-up a title (e.g. client + PO).');
  if (!groupName) throw new UserError('Name the WhatsApp group (exactly as on WhatsApp; the app number must be in it).');
  if (!items.length) throw new UserError('Type at least one point, one per line.');
  const hrs = Math.round(Number(input.intervalHours ?? 24)); // Puja 22-12-2026: client reminder once a day
  if (!Number.isFinite(hrs) || hrs < 1 || hrs > 72) throw new UserError('Interval must be 1–72 hours.');
  let orderId: number | null = null;
  const po = str(input.po, 100);
  if (po) {
    const o = await prisma.order.findFirst({ where: { poNumber: { equals: po, mode: 'insensitive' } }, select: { id: true } });
    if (!o) throw new UserError(`No order with PO ${po}.`);
    orderId = o.id;
  }
  const r = await prisma.clientQueryFollowup.create({
    data: { orderId, title, groupName, mentionNumbers: str(input.mentionNumbers, 500) || null, greeting: str(input.greeting, 300) || null, closingNote: str(input.closingNote, 1000) || null, items, intervalHours: hrs, createdByName: u.name },
  });
  await log(r.id, 'created', null, `${title} → ${groupName}, ${items.length} point(s), every ${hrs} h`, u);
  return `Follow-up created – first reminder at the next hourly run within staff hours.`;
}

export async function answerClientFollowupItem(id: number, key: string, answer: unknown, u: AuthUser) {
  const r = await get(id);
  const items = parseItems(r.items);
  const it = items.find((i) => i.key === key);
  if (!it) throw new UserError('Point not found.');
  const reopen = !!it.answeredOn;
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const next: FollowupItem[] = items.map((i) => (i.key === key ? { ...i, answeredOn: reopen ? null : today, answer: reopen ? null : str(answer, 1000) || null } : i));
  const allDone = !pendingItems(next).length;
  const status = allDone && r.status !== 'CLOSED' ? 'ANSWERED' : !allDone && r.status === 'ANSWERED' ? 'OPEN' : r.status;
  await prisma.clientQueryFollowup.update({ where: { id }, data: { items: next, status, updatedAt: new Date() } });
  await log(id, `point (${key})`, reopen ? `answered ${it.answeredOn}` : 'pending', reopen ? 'pending again' : `answered${str(answer) ? `: ${str(answer)}` : ''}`, u);
  if (status !== r.status) await log(id, 'status', r.status, status, u);
  return allDone ? 'All points answered – reminders stopped.' : reopen ? 'Point open again – it goes in the next reminder.' : 'Point marked answered – dropped from the reminders.';
}

export async function setClientFollowupStatus(id: number, action: 'hold' | 'resume' | 'close', reason: unknown, u: AuthUser) {
  const r = await get(id);
  const why = str(reason, 500);
  if ((action === 'hold' || action === 'close') && !why) throw new UserError('A reason is needed.');
  const data =
    action === 'hold' ? { status: 'HELD', holdReason: why } : action === 'close' ? { status: 'CLOSED', closedReason: why } : { status: pendingItems(parseItems(r.items)).length ? 'OPEN' : 'ANSWERED', holdReason: null, closedReason: null };
  await prisma.clientQueryFollowup.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
  await log(id, 'status', r.status, `${data.status}${why ? ` – ${why}` : ''}`, u);
  return action === 'hold' ? 'On hold – no reminders.' : action === 'close' ? 'Closed.' : 'Resumed.';
}

export async function updateClientFollowup(id: number, input: Record<string, unknown>, u: AuthUser) {
  const r = await get(id);
  const data: Record<string, unknown> = {};
  if (input.mentionNumbers !== undefined) data.mentionNumbers = str(input.mentionNumbers, 500) || null;
  if (input.greeting !== undefined) data.greeting = str(input.greeting, 300) || null;
  if (input.closingNote !== undefined) data.closingNote = str(input.closingNote, 1000) || null;
  if (input.groupName !== undefined) {
    if (!str(input.groupName)) throw new UserError('Group name cannot be empty.');
    data.groupName = str(input.groupName, 200);
  }
  if (input.intervalHours !== undefined) {
    const h = Math.round(Number(input.intervalHours));
    if (!Number.isFinite(h) || h < 1 || h > 72) throw new UserError('Interval must be 1–72 hours.');
    data.intervalHours = h;
  }
  if (input.addItems !== undefined && str(input.addItems)) {
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const old = parseItems(r.items);
    const add = itemsFromLines(str(input.addItems, 8000), today, '').map((i, k) => ({ ...i, key: String.fromCharCode(97 + ((old.length + k) % 26)) }));
    data.items = [...old, ...add];
    if (r.status === 'ANSWERED') data.status = 'OPEN';
  }
  if (!Object.keys(data).length) return 'Nothing changed.';
  const rec = r as unknown as Record<string, unknown>;
  await prisma.clientQueryFollowup.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
  for (const [k, v] of Object.entries(data)) await log(id, k, k === 'items' ? JSON.stringify(rec[k]) : rec[k] == null ? null : String(rec[k]), typeof v === 'string' ? v : JSON.stringify(v), u);
  return 'Saved.';
}

/** The client's latest message in the group since our last reminder (or since an Admin resumed it); throws when unreadable. */
async function replySinceLast(r: Row, jid: string): Promise<GroupMsg | null> {
  const { serverMessages } = await import('@/modules/stores/server/waLog');
  const { parseEvolutionMessage } = await import('@/lib/wa/inbound');
  const rows = await serverMessages({ chatJid: jid });
  const msgs = rows.map(parseEvolutionMessage).filter((m): m is NonNullable<typeof m> => !!m && m.chatJid === jid);
  if (!msgs.length) throw new Error('no message of this group on the WhatsApp server');
  const resumed = await prisma.editLog.findFirst({ where: { tableName: T, recordId: r.id, fieldName: 'status', newValue: { startsWith: 'OPEN' } }, orderBy: { id: 'desc' }, select: { createdAt: true } });
  const since = [r.lastSentAt, resumed?.createdAt, r.createdAt].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
  const people = await prisma.person.findMany({ where: { status: 'ACTIVE' }, select: { name: true } }).catch(() => []);
  return clientReply(msgs, since, [...people.map((p) => p.name), 'Puja Agarwal', 'Arpan Pal']);
}

/** Send one follow-up now (Admin "Send now", or the job). force = outside the interval / staff hours (Admin only). */
async function sendOne(r: Row, opts: { force?: boolean; dryRun?: boolean; u?: AuthUser | null } = {}) {
  const items = parseItems(r.items);
  const text = followupText({ ...r, items }, mentionList(r.mentionNumbers), new Date());
  if (!text) return { id: r.id, sent: false, note: 'nothing pending' };
  if (opts.dryRun) return { id: r.id, sent: false, wouldSend: true, group: r.groupName, text };
  const jid = await groupJid(r.groupName).catch((e: Error) => {
    throw new UserError(`WhatsApp group list: ${e.message}`);
  });
  if (!jid) {
    const msg = `group "${r.groupName}" not found on the app's WhatsApp number – add the AI Team number to the group / check the name`;
    await prisma.clientQueryFollowup.update({ where: { id: r.id }, data: { lastResult: `FAILED – ${msg}` } });
    return { id: r.id, sent: false, error: msg };
  }
  // Puja 25-12-2026: the group is read right before every reminder – the client wrote after our last one = hold, not send.
  let reply: GroupMsg | null;
  try {
    reply = await replySinceLast(r, jid);
  } catch (e) {
    const msg = `not sent – the group's messages could not be read (${(e as Error).message}), so a reply cannot be ruled out`;
    await prisma.clientQueryFollowup.update({ where: { id: r.id }, data: { lastResult: msg.slice(0, 1000) } });
    return { id: r.id, sent: false, error: msg };
  }
  if (reply) {
    const why = `Client wrote in the group on ${new Date(reply.sentAt!.getTime() + 5.5 * 3600_000).toISOString().slice(0, 16).replace('T', ' ')} (${reply.senderName ?? 'member'}): "${(reply.body ?? '').slice(0, 200)}" – mark the answered points, then Resume`;
    await prisma.clientQueryFollowup.update({ where: { id: r.id }, data: { status: 'HELD', holdReason: why.slice(0, 500), lastResult: 'HELD – client replied', updatedAt: new Date() } });
    await log(r.id, 'status', r.status, `HELD – ${why}`, opts.u ?? null);
    return { id: r.id, sent: false, error: why };
  }
  const res = await sendWhatsAppMention(jid, text, mentionList(r.mentionNumbers));
  const now = new Date();
  await prisma.clientQueryFollowup.update({
    where: { id: r.id },
    data: res.ok ? { lastSentAt: now, sendCount: { increment: 1 }, lastResult: `SENT ${now.toISOString()}` } : { lastResult: `FAILED – ${res.error ?? 'unknown'}` },
  });
  await log(r.id, 'reminder', null, res.ok ? `Reminder ${r.sendCount + 1} sent to ${r.groupName}${opts.force ? ' (Send now)' : ''}` : `Send failed: ${res.error}`, opts.u ?? null);
  return { id: r.id, sent: res.ok, error: res.ok ? undefined : res.error };
}

export async function sendClientFollowupNow(id: number, u: AuthUser) {
  const r = await get(id);
  if (r.status !== 'OPEN') throw new UserError('Only an open follow-up can be sent.');
  const out = await sendOne(r, { force: true, u });
  if (!out.sent) throw new UserError(out.error || out.note || 'Not sent.');
  return `Reminder ${r.sendCount + 1} sent to ${r.groupName}.`;
}

/** Scheduler job 'client-query-followup' (hourly). */
export async function runClientFollowups(opts: { dryRun?: boolean } = {}) {
  const now = new Date();
  const ex = (await import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}))) as Record<string, string>;
  if (!inStaffHours(now, ex.CUTTING_REVIEW_HOLIDAYS ?? '')) return { sent: 0, note: 'outside staff hours (9–19 Mon–Sat, holidays off)' };
  const job = await prisma.scheduledJob.findUnique({ where: { jobKey: 'client-query-followup' }, select: { autoSend: true } });
  // Puja 22-12-2026 ("client ko reminder din mein ek baar hi"): never twice on the same IST day, whatever the interval.
  // Puja 22-12-2026: "LCC ko koi reminder nahi jaega" – exec_settings CLIENT_REMIND_SKIP (words in title / group).
  const skip = String(ex.CLIENT_REMIND_SKIP ?? 'LCC,Chelligada').split(/[,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const rows = (await prisma.clientQueryFollowup.findMany({ where: { status: 'OPEN' }, orderBy: { id: 'asc' } })).filter((r) => isDue({ ...r, items: parseItems(r.items) }, now) && !(r.lastSentAt && ist(r.lastSentAt) === ist(now)) && !skip.some((w) => `${r.title} ${r.groupName}`.toLowerCase().includes(w)));
  if (!rows.length) return { sent: 0, note: 'nothing due' };
  const dry = opts.dryRun || !job?.autoSend;
  const results = [];
  for (const r of rows) results.push(await sendOne(r, { dryRun: dry }).catch((e: Error) => ({ id: r.id, sent: false, error: e.message })));
  return { sent: results.filter((x) => x.sent).length, due: rows.length, dryRun: dry || undefined, results };
}
