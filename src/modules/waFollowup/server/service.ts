import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { sendWhatsApp } from '@/lib/whatsapp';
import { waNumber } from '@/lib/whatsappText';
import { digits } from '@/lib/wa/outboxRules';
import {
  formatNo,
  lccCandidates,
  messageText,
  newCandidates,
  planResends,
  replyChain,
  type Candidate,
  type FollowupRec,
  type FollowupStatus,
  type FollowupType,
  type RegisterRow,
  type ResendMode,
} from '@/lib/waFollowup/core';

// WhatsApp Follow-up (Puja 21-12-2026). Guarded raw SQL (migration 20261231200000_wa_followup_tab) like the message record,
// so the rest of the app never fails while the tables are not on the server yet. Every record = one number = one message.
// Sends go through the app's own WhatsApp path (Evolution, AI Team number) to Puja's number only – never to the sending
// number, never to a "message yourself" chat. Nothing is sent unless the job wa-followup has auto-send ON (else preview).

export const JOB_KEY = 'wa-followup';
const DEFAULT_TO = '8820044755';
const testRun = () => process.env.NODE_ENV === 'test' || !!process.env.NODE_TEST_CONTEXT;

type Raw = {
  id: number; no: number; type_key: string; subject: string; body: string; to_number: string; status: string; send_state: string; send_error: string | null;
  sent_at: Date | null; provider_id: string | null; reply_text: string | null; replied_at: Date | null; resend_of: number | null; superseded_by: number | null;
  resend_count: number; ref_key: string | null; origin_task: string | null; created_by: string | null; created_at: Date;
};

const toRec = (r: Raw): FollowupRec => ({
  id: r.id, no: r.no, typeKey: r.type_key, subject: r.subject, body: r.body, status: r.status as FollowupStatus, sentAt: r.sent_at, createdAt: r.created_at,
  providerId: r.provider_id, replyText: r.reply_text, repliedAt: r.replied_at, resendOf: r.resend_of, supersededBy: r.superseded_by, refKey: r.ref_key,
});

async function settings() {
  const ex = (await import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}))) as Record<string, string>;
  return {
    to: digits(ex.WA_FOLLOWUP_TO || DEFAULT_TO) || DEFAULT_TO,
    from: [ex.CUTTING_REVIEW_WA_FROM, process.env.WA_FROM_NUMBER].map((x) => digits(x)).filter(Boolean),
    holidays: ex.CUTTING_REVIEW_HOLIDAYS ?? '',
    // Her reply may come from either of her numbers; extra numbers can be added in exec_settings WA_FOLLOWUP_REPLY_FROM.
    replyFrom: [ex.WA_FOLLOWUP_TO || DEFAULT_TO, ...String(ex.WA_FOLLOWUP_REPLY_FROM ?? '').split(/[\s,;]+/)].map((x) => digits(x)).filter(Boolean),
    pujaInstance: String(ex.WA_FOLLOWUP_PUJA_INSTANCE ?? process.env.EVOLUTION_INSTANCE_PUJA ?? '').trim(),
  };
}

async function event(id: number, ev: string, detail: string | null, by: string | null) {
  await prisma.$executeRaw(Prisma.sql`INSERT INTO wa_followup_events (followup_id, event, detail, by_name) VALUES (${id}, ${ev}, ${detail?.slice(0, 2000) ?? null}, ${by ?? 'system'})`).catch(() => undefined);
}

// ---- types registry ------------------------------------------------------------------------------------------------

export async function listTypes(): Promise<{ types: (FollowupType & { instructionBy: string | null })[]; setUp: boolean }> {
  try {
    const rows = await prisma.$queryRaw<{ type_key: string; label: string; instruction: string; instruction_by: string | null; resend_mode: string; resend_every_days: number; forward_to: string | null; source_task: string | null; active: boolean }[]>(
      Prisma.sql`SELECT type_key, label, instruction, instruction_by, resend_mode, resend_every_days, forward_to, source_task, active FROM wa_followup_types ORDER BY type_key`,
    );
    return { setUp: true, types: rows.map((r) => ({ key: r.type_key, label: r.label, instruction: r.instruction, instructionBy: r.instruction_by, resendMode: r.resend_mode as ResendMode, resendEveryDays: r.resend_every_days, forwardTo: r.forward_to, sourceTask: r.source_task, active: r.active })) };
  } catch {
    return { setUp: false, types: [] };
  }
}

const MODES: ResendMode[] = ['DAILY', 'DAILY_WORKING', 'EVERY_N_DAYS', 'NEVER'];

/** Puja's instruction for a type (or a new type). Admin only (the action checks). */
export async function saveType(input: Record<string, unknown>, u: AuthUser): Promise<string> {
  const key = String(input.key ?? '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 40);
  const label = String(input.label ?? '').trim().slice(0, 200);
  const instruction = String(input.instruction ?? '').trim().slice(0, 4000);
  const mode = String(input.resendMode ?? 'DAILY') as ResendMode;
  const every = Math.max(1, Math.min(60, Math.round(Number(input.resendEveryDays ?? 1)) || 1));
  const forwardTo = String(input.forwardTo ?? '').trim().slice(0, 300) || null;
  if (!key) throw new UserError('A type needs a key (letters, digits, _).');
  if (!label) throw new UserError('A type needs a name.');
  if (!instruction) throw new UserError("Write Puja's instruction for this type.");
  if (!MODES.includes(mode)) throw new UserError('Unknown re-send rule.');
  const by = auditUser(u).userName;
  await prisma.$executeRaw(Prisma.sql`INSERT INTO wa_followup_types (type_key, label, instruction, instruction_by, resend_mode, resend_every_days, forward_to, active, updated_at)
    VALUES (${key}, ${label}, ${instruction}, ${by}, ${mode}, ${every}, ${forwardTo}, ${input.active !== false}, now())
    ON CONFLICT (type_key) DO UPDATE SET label = EXCLUDED.label, instruction = EXCLUDED.instruction, instruction_by = EXCLUDED.instruction_by, resend_mode = EXCLUDED.resend_mode,
      resend_every_days = EXCLUDED.resend_every_days, forward_to = EXCLUDED.forward_to, active = EXCLUDED.active, updated_at = now()`);
  await prisma.editLog.create({ data: { tableName: 'wa_followup_types', recordId: 0, fieldName: key, oldValue: null, newValue: `${mode}/${every} d · ${instruction}`.slice(0, 2000), ...auditUser(u) } }).catch(() => undefined);
  return `Type ${key} saved.`;
}

// ---- records ---------------------------------------------------------------------------------------------------------

async function allRecs(): Promise<Raw[]> {
  return prisma.$queryRaw<Raw[]>(Prisma.sql`SELECT * FROM wa_followups ORDER BY no`);
}

/** One query = one record. A record still WAITING for the same type + ref_key is returned instead of a second one. */
export async function createFollowup(c: { typeKey: string; subject: string; body?: string; refKey?: string | null; originTask?: string | null; by?: string | null }): Promise<{ id: number; no: number; created: boolean }> {
  const subject = c.subject.trim().slice(0, 300);
  if (!subject) throw new UserError('Give the follow-up a subject.');
  const types = await listTypes();
  if (!types.types.some((t) => t.key === c.typeKey)) throw new UserError(`Unknown follow-up type ${c.typeKey}.`);
  if (c.refKey) {
    const dup = await prisma.$queryRaw<{ id: number; no: number }[]>(Prisma.sql`SELECT id, no FROM wa_followups WHERE type_key = ${c.typeKey} AND ref_key = ${c.refKey} AND status = 'WAITING' ORDER BY no DESC LIMIT 1`);
    if (dup[0]) return { id: dup[0].id, no: dup[0].no, created: false };
  }
  const s = await settings();
  const rows = await prisma.$queryRaw<{ id: number; no: number }[]>(Prisma.sql`INSERT INTO wa_followups (type_key, subject, body, to_number, ref_key, origin_task, created_by)
    VALUES (${c.typeKey}, ${subject}, ${(c.body ?? '').trim().slice(0, 3000)}, ${s.to}, ${c.refKey ?? null}, ${c.originTask ?? null}, ${c.by ?? 'system'}) RETURNING id, no`);
  await event(rows[0].id, 'CREATED', `${formatNo(rows[0].no)} · ${c.typeKey}`, c.by ?? null);
  return { id: rows[0].id, no: rows[0].no, created: true };
}

export interface SendOutcome { id: number; no: number; sent: boolean; error?: string; skipped?: string }

/** Send ONE record as ONE WhatsApp message (its own number first). Never to the sending number. */
async function sendRecord(r: Raw, oldNo: number | null, label: string | null, opts: { by?: string | null } = {}): Promise<SendOutcome> {
  const s = await settings();
  const to = digits(r.to_number);
  if (!to || s.from.includes(to)) return { id: r.id, no: r.no, sent: false, skipped: 'sending number – never message yourself' };
  if (testRun()) return { id: r.id, no: r.no, sent: false, skipped: 'test run – WhatsApp blocked' };
  const num = waNumber(to);
  if (!num) return { id: r.id, no: r.no, sent: false, skipped: 'not a mobile number' };
  const text = messageText({ no: r.no, subject: r.subject, body: r.body, reminderOfNo: oldNo, typeLabel: label });
  const res = (await sendWhatsApp([num], text))[0];
  if (res?.ok) {
    await prisma.$executeRaw(Prisma.sql`UPDATE wa_followups SET send_state = 'SENT', send_error = NULL, sent_at = now(), provider_id = ${res.id ?? null} WHERE id = ${r.id}`);
    await event(r.id, 'SENT', `to ${num}`, opts.by ?? null);
    const { recordOwnSend } = await import('@/modules/stores/server/waLog');
    await recordOwnSend({ messageId: res.id, chatJid: `${num}@s.whatsapp.net`, body: text });
    return { id: r.id, no: r.no, sent: true };
  }
  const err = (res?.error ?? 'unknown').slice(0, 300);
  await prisma.$executeRaw(Prisma.sql`UPDATE wa_followups SET send_state = 'FAILED', send_error = ${err} WHERE id = ${r.id}`);
  await event(r.id, 'FAILED', err, opts.by ?? null);
  return { id: r.id, no: r.no, sent: false, error: err };
}

async function raw(id: number): Promise<Raw> {
  const r = (await prisma.$queryRaw<Raw[]>(Prisma.sql`SELECT * FROM wa_followups WHERE id = ${id}`))[0];
  if (!r) throw new UserError('Follow-up not found.');
  return r;
}

/** Replace a waiting record by a fresh one with a NEW number (old = SUPERSEDED, linked both ways). Returns the new row. */
async function supersede(oldId: number): Promise<Raw> {
  const old = await raw(oldId);
  const s = await settings();
  const fresh = (
    await prisma.$queryRaw<Raw[]>(Prisma.sql`INSERT INTO wa_followups (type_key, subject, body, to_number, ref_key, origin_task, created_by, resend_of, resend_count)
      VALUES (${old.type_key}, ${old.subject}, ${old.body}, ${s.to}, ${old.ref_key}, ${old.origin_task}, 'system (re-send)', ${old.id}, ${old.resend_count + 1}) RETURNING *`)
  )[0];
  await prisma.$executeRaw(Prisma.sql`UPDATE wa_followups SET status = 'SUPERSEDED', superseded_by = ${fresh.id} WHERE id = ${old.id} AND status = 'WAITING'`);
  await event(old.id, 'SUPERSEDED', `replaced by ${formatNo(fresh.no)}`, 'system');
  await event(fresh.id, 'CREATED', `re-send of ${formatNo(old.no)}`, 'system');
  return fresh;
}

// ---- generators ----------------------------------------------------------------------------------------------------

/** LCC PO 42008150: one candidate per approval-register row still "Sent" (see lccCandidates). */
export async function lccFromRegister(po = '42008150'): Promise<Candidate[]> {
  const order = await prisma.order.findUnique({ where: { poNumber: po }, select: { id: true } });
  if (!order) return [];
  const rows = await prisma.approvalRegister.findMany({ where: { orderId: order.id }, select: { id: true, docType: true, docNo: true, rev: true, title: true, status: true, dateSent: true, supersededById: true } });
  const reg: RegisterRow[] = rows.map((r) => ({ ...r, dateSent: r.dateSent ? r.dateSent.toISOString().slice(0, 10) : null }));
  return lccCandidates(po, reg);
}

async function candidates(): Promise<Candidate[]> {
  return lccFromRegister().catch(() => []);
}

// ---- the daily run + preview ---------------------------------------------------------------------------------------

export interface PreviewItem { kind: 'NEW' | 'RESEND' | 'RETRY'; no: string; typeKey: string; supersedes?: string; text: string }

/**
 * What a run would do, without writing or sending anything. Numbers shown are the NEXT ones in the sequence (peeked, not
 * reserved): the real run takes them in the same order unless another record is made in between.
 */
export async function previewRun(now = new Date()): Promise<{ items: PreviewItem[]; to: string; setUp: boolean; autoSend: boolean; note?: string }> {
  const t = await listTypes();
  const s = await settings();
  const job = await prisma.scheduledJob.findUnique({ where: { jobKey: JOB_KEY }, select: { autoSend: true } }).catch(() => null);
  if (!t.setUp) return { items: [], to: s.to, setUp: false, autoSend: !!job?.autoSend, note: 'Migration 20261231200000_wa_followup_tab is not applied on this server yet.' };
  const types = new Map(t.types.map((x) => [x.key, x]));
  const recs = (await allRecs()).map(toRec);
  const seq = await prisma.$queryRaw<{ last: bigint; called: boolean }[]>(Prisma.sql`SELECT last_value AS last, is_called AS called FROM wa_followup_no_seq`);
  let next = Number(seq[0]?.last ?? 0) + (seq[0]?.called ? 1 : 0);
  const items: PreviewItem[] = [];
  for (const c of newCandidates(await candidates(), recs)) {
    items.push({ kind: 'NEW', no: formatNo(next), typeKey: c.typeKey, text: messageText({ no: next, subject: c.subject, body: c.body }) });
    next++;
  }
  for (const p of planResends(recs, types, now, s.holidays)) {
    items.push({ kind: 'RESEND', no: formatNo(next), typeKey: p.typeKey, supersedes: formatNo(p.oldNo), text: messageText({ no: next, subject: p.subject, body: p.body, reminderOfNo: p.oldNo }) });
    next++;
  }
  const failed = await prisma.$queryRaw<Raw[]>(Prisma.sql`SELECT * FROM wa_followups WHERE status = 'WAITING' AND send_state IN ('QUEUED', 'FAILED') ORDER BY no`);
  for (const r of failed) items.push({ kind: 'RETRY', no: formatNo(r.no), typeKey: r.type_key, text: messageText({ no: r.no, subject: r.subject, body: r.body }) });
  return { items, to: s.to, setUp: true, autoSend: !!job?.autoSend };
}

/** Scheduler job wa-followup (daily) and the tab's "Run now". Auto-send OFF = preview only, nothing written or sent. */
export async function runFollowups(opts: { dryRun?: boolean; now?: Date; by?: string } = {}) {
  const now = opts.now ?? new Date();
  const job = await prisma.scheduledJob.findUnique({ where: { jobKey: JOB_KEY }, select: { autoSend: true } }).catch(() => null);
  if (opts.dryRun || !job?.autoSend) {
    const p = await previewRun(now);
    return { dryRun: true, reason: opts.dryRun ? 'dry run' : 'job auto-send is OFF', would: p.items.map((i) => `${i.no} ${i.kind} ${i.typeKey}${i.supersedes ? ` (replaces ${i.supersedes})` : ''}`) };
  }
  const t = await listTypes();
  if (!t.setUp) return { dryRun: false, note: 'tables not applied' };
  const types = new Map(t.types.map((x) => [x.key, x]));
  const s = await settings();
  const out: SendOutcome[] = [];
  // 1. New records from the app's own data (one per item; an item already waiting is skipped).
  let recs = (await allRecs()).map(toRec);
  for (const c of newCandidates(await candidates(), recs)) {
    const made = await createFollowup({ typeKey: c.typeKey, subject: c.subject, body: c.body, refKey: c.refKey, originTask: c.originTask, by: 'system (generator)' });
    if (made.created) out.push(await sendRecord(await raw(made.id), null, null, { by: opts.by }));
  }
  // 2. Re-send what is still waiting, each with a NEW number, by its type's instruction.
  recs = (await allRecs()).map(toRec);
  for (const p of planResends(recs, types, now, s.holidays)) {
    const fresh = await supersede(p.oldId);
    out.push(await sendRecord(fresh, p.oldNo, null, { by: opts.by }));
  }
  // 3. Records whose send failed (or was never attempted) are sent again under the SAME number – a failed send is not a reminder.
  const retry = await prisma.$queryRaw<Raw[]>(Prisma.sql`SELECT * FROM wa_followups WHERE status = 'WAITING' AND send_state IN ('QUEUED', 'FAILED') AND id NOT IN (${Prisma.join([-1, ...out.map((o) => o.id)])}) ORDER BY no`);
  for (const r of retry) out.push(await sendRecord(r, null, null, { by: opts.by }));
  return { dryRun: false, sent: out.filter((x) => x.sent).length, failed: out.filter((x) => x.error).length, results: out };
}

/** Send one record now (tab button; Admin). A re-send creates a new number. */
export async function sendNow(id: number, u: AuthUser): Promise<string> {
  const r = await raw(id);
  if (r.status !== 'WAITING') throw new UserError('Only a record that is still waiting can be sent.');
  if (r.send_state === 'SENT') {
    const fresh = await supersede(id);
    const o = await sendRecord(fresh, r.no, null, { by: auditUser(u).userName });
    if (!o.sent) throw new UserError(o.error ?? o.skipped ?? 'Not sent.');
    return `Sent again as ${formatNo(fresh.no)} (replaces ${formatNo(r.no)}).`;
  }
  const o = await sendRecord(r, null, null, { by: auditUser(u).userName });
  if (!o.sent) throw new UserError(o.error ?? o.skipped ?? 'Not sent.');
  return `${formatNo(r.no)} sent.`;
}

export async function createManual(input: Record<string, unknown>, u: AuthUser): Promise<string> {
  const made = await createFollowup({ typeKey: String(input.typeKey ?? 'GENERAL_QUERY'), subject: String(input.subject ?? ''), body: String(input.body ?? ''), refKey: String(input.refKey ?? '').trim() || null, originTask: String(input.originTask ?? '').trim() || 'typed in the tab', by: auditUser(u).userName });
  return made.created ? `${formatNo(made.no)} created – it goes with the next run (or press Send now).` : `${formatNo(made.no)} is already waiting for this item – no second record made.`;
}

// ---- replies -------------------------------------------------------------------------------------------------------

/**
 * A message from Puja's number: matched by the number she writes first ("C-0003 approved"), else by the message she quoted.
 * Saves her reply on the record; every record in the chain (old number -> re-sent number) is closed as REPLIED, the one she
 * answered keeps its own status if it was already SUPERSEDED but gets her reply text. Returns the number of records changed.
 */
export async function recordReply(from: string, text: string, quotedId: string | null, messageId: string | null = null): Promise<{ matched: string | null; closed: number }> {
  const s = await settings();
  if (!s.replyFrom.includes(digits(from))) return { matched: null, closed: 0 };
  let recs: FollowupRec[];
  try {
    recs = (await allRecs()).map(toRec);
  } catch {
    return { matched: null, closed: 0 };
  }
  const hit = replyChain(recs, text, quotedId);
  if (!hit) return { matched: null, closed: 0 };
  const reply = hit.reply.slice(0, 3000);
  let closed = 0;
  for (const rec of hit.chain) {
    const isAnswered = rec.id === hit.answered.id;
    if (rec.status === 'WAITING') {
      await prisma.$executeRaw(Prisma.sql`UPDATE wa_followups SET status = 'REPLIED', reply_text = ${reply}, replied_at = now(), reply_message_id = ${messageId} WHERE id = ${rec.id} AND status = 'WAITING'`);
      await event(rec.id, 'REPLIED', reply, 'Puja');
      closed++;
    } else if (isAnswered && !rec.replyText) {
      await prisma.$executeRaw(Prisma.sql`UPDATE wa_followups SET reply_text = ${reply}, replied_at = now(), reply_message_id = ${messageId} WHERE id = ${rec.id}`);
      await event(rec.id, 'REPLY_SAVED', `reply to an older number: ${reply}`, 'Puja');
    }
  }
  return { matched: formatNo(hit.answered.no), closed };
}

/** A reply typed by hand in the tab (a reply that did not come through WhatsApp, e.g. by phone). */
export async function markRepliedManual(id: number, replyText: unknown, u: AuthUser): Promise<string> {
  const r = await raw(id);
  const reply = String(replyText ?? '').trim().slice(0, 3000);
  if (!reply) throw new UserError("Type Puja's reply.");
  const by = auditUser(u).userName;
  const recs = (await allRecs()).map(toRec);
  const hit = replyChain(recs, `${formatNo(r.no)} ${reply}`, null);
  for (const rec of hit?.chain ?? []) {
    if (rec.status === 'WAITING') {
      await prisma.$executeRaw(Prisma.sql`UPDATE wa_followups SET status = 'REPLIED', reply_text = ${reply}, replied_at = now() WHERE id = ${rec.id} AND status = 'WAITING'`);
      await event(rec.id, 'REPLIED', `typed in the tab: ${reply}`, by);
    }
  }
  return `${formatNo(r.no)}: reply saved.`;
}

// ---- views ---------------------------------------------------------------------------------------------------------

export interface LogRow {
  id: number; no: string; type: string; typeLabel: string; subject: string; message: string; sentAt: string | null; status: string; sendState: string; sendError: string | null;
  reply: string | null; repliedAt: string | null; instruction: string; originTask: string | null; resendOf: string | null; supersededBy: string | null;
}
const ist = (d: Date | null) => (d ? new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') : null);

export async function listLog(filter: { status?: string; q?: string } = {}): Promise<{ rows: LogRow[]; setUp: boolean }> {
  const t = await listTypes();
  if (!t.setUp) return { rows: [], setUp: false };
  const types = new Map(t.types.map((x) => [x.key, x]));
  const all = await allRecs();
  const byId = new Map(all.map((r) => [r.id, r]));
  const q = (filter.q ?? '').trim().toLowerCase();
  const rows = all
    .filter((r) => (!filter.status || r.status === filter.status) && (!q || `${formatNo(r.no)} ${r.subject} ${r.body} ${r.reply_text ?? ''} ${r.type_key}`.toLowerCase().includes(q)))
    .reverse()
    .slice(0, 500)
    .map((r) => ({
      id: r.id, no: formatNo(r.no), type: r.type_key, typeLabel: types.get(r.type_key)?.label ?? r.type_key, subject: r.subject,
      message: messageText({ no: r.no, subject: r.subject, body: r.body, reminderOfNo: r.resend_of ? byId.get(r.resend_of)?.no ?? null : null }),
      sentAt: ist(r.sent_at), status: r.status, sendState: r.send_state, sendError: r.send_error, reply: r.reply_text, repliedAt: ist(r.replied_at),
      instruction: types.get(r.type_key)?.instruction ?? '', originTask: r.origin_task,
      resendOf: r.resend_of ? formatNo(byId.get(r.resend_of)?.no ?? 0) : null, supersededBy: r.superseded_by ? formatNo(byId.get(r.superseded_by)?.no ?? 0) : null,
    }));
  return { rows, setUp: true };
}

export async function counts(): Promise<Record<string, number>> {
  try {
    const g = await prisma.$queryRaw<{ status: string; n: bigint }[]>(Prisma.sql`SELECT status, count(*) AS n FROM wa_followups GROUP BY status`);
    return Object.fromEntries(g.map((x) => [x.status, Number(x.n)]));
  } catch {
    return {};
  }
}

export interface InboxRow { id: number; at: string; chat: string; fromMe: boolean; sender: string | null; senderName: string | null; body: string | null; instance: string | null }

/**
 * Log of Puja's number: her replies and the app's numbered messages (chat with her number), plus – when her own number is
 * also connected to an Evolution instance whose webhook points at /api/n8n/wa-webhook – the messages others send to her
 * number (the webhook keeps the instance name; exec_settings WA_FOLLOWUP_PUJA_INSTANCE names that instance).
 */
export async function listInbox(limit = 300): Promise<{ rows: InboxRow[]; setUp: boolean; pujaInstance: string }> {
  const s = await settings();
  const jid = `91${s.to}@s.whatsapp.net`;
  try {
    const rows = await prisma.$queryRaw<{ id: number; chat_jid: string; from_me: boolean; sender: string | null; sender_name: string | null; body: string | null; at: string; instance: string | null }[]>(Prisma.sql`
      SELECT id, chat_jid, from_me, sender, sender_name, body, raw->>'instance' AS instance,
             to_char(COALESCE(sent_at, created_at) AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') AS at
      FROM wa_messages
      WHERE chat_jid = ${jid} ${s.pujaInstance ? Prisma.sql`OR raw->>'instance' = ${s.pujaInstance}` : Prisma.empty}
      ORDER BY COALESCE(sent_at, created_at) DESC LIMIT ${limit}`);
    return { setUp: true, pujaInstance: s.pujaInstance, rows: rows.map((r) => ({ id: r.id, at: r.at, chat: r.chat_jid.replace(/@.*$/, ''), fromMe: r.from_me, sender: r.sender, senderName: r.sender_name, body: r.body, instance: r.instance })) };
  } catch {
    return { setUp: false, rows: [], pujaInstance: s.pujaInstance };
  }
}
