import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { parseEvolutionMessage, webhookItems } from '@/lib/wa/inbound';
import { pujaSender, type WaSender } from '@/lib/wa/sender';

// WhatsApp message record (Puja 21-12-2026): every message in the chats / groups of the app's WhatsApp number, in and
// out (Evolution webhook MESSAGES_UPSERT → /api/n8n/wa-webhook). Stored once per message id; a reply quoting an app message
// or naming its #no. closes that outbox item (REPLIED). Guarded raw SQL (migration 20261231100000_wa_messages).

export async function recordWebhook(body: unknown): Promise<{ stored: number; replies: number }> {
  let stored = 0;
  let replies = 0;
  const { recordWaReply } = await import('./common');
  for (const it of webhookItems(body)) {
    const m = parseEvolutionMessage(it);
    if (!m) continue;
    const outbox = m.fromMe
      ? (await prisma.waOutbox.findFirst({ where: { providerId: m.messageId }, select: { id: true } }).catch(() => null))?.id ?? null
      : null;
    const n = await prisma
      .$executeRaw(
        Prisma.sql`INSERT INTO wa_messages (message_id, chat_jid, from_me, sender, sender_name, body, kind, quoted_id, outbox_id, sent_at, raw)
          VALUES (${m.messageId}, ${m.chatJid}, ${m.fromMe}, ${m.sender}, ${m.senderName}, ${m.body}, ${m.kind}, ${m.quotedId}, ${outbox}, ${m.sentAt}, ${JSON.stringify(it).slice(0, 20000)}::jsonb)
          ON CONFLICT (message_id, chat_jid) DO NOTHING`,
      )
      .catch(() => 0);
    stored += n;
    if (n && !m.fromMe && m.body && (m.quotedId || /#\d+/.test(m.body))) {
      const r = await recordWaReply(m.sender ?? '', m.body, m.quotedId).catch(() => ({ closed: 0 }));
      replies += r.closed;
    }
  }
  return { stored, replies };
}

export interface WaLogRow { id: number; chat: string; chatName: string | null; fromMe: boolean; sender: string | null; senderName: string | null; body: string | null; kind: string | null; outboxId: number | null; at: string }

export async function listWaLog(q: string, limit = 300): Promise<{ rows: WaLogRow[]; setUp: boolean }> {
  const t = q.trim();
  const like = `%${t}%`;
  try {
    const rows = await prisma.$queryRaw<{ id: number; chat_jid: string; chat_name: string | null; from_me: boolean; sender: string | null; sender_name: string | null; body: string | null; kind: string | null; outbox_id: number | null; at: string }[]>(Prisma.sql`
      SELECT id, chat_jid, chat_name, from_me, sender, sender_name, body, kind, outbox_id,
             to_char(COALESCE(sent_at, created_at) AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') AS at
      FROM wa_messages
      WHERE ${t ? Prisma.sql`(body ILIKE ${like} OR sender ILIKE ${like} OR sender_name ILIKE ${like} OR chat_name ILIKE ${like} OR chat_jid ILIKE ${like})` : Prisma.sql`true`}
      ORDER BY COALESCE(sent_at, created_at) DESC LIMIT ${limit}`);
    return { setUp: true, rows: rows.map((r) => ({ id: r.id, chat: r.chat_jid, chatName: r.chat_name, fromMe: r.from_me, sender: r.sender, senderName: r.sender_name, body: r.body, kind: r.kind, outboxId: r.outbox_id, at: r.at })) };
  } catch {
    return { setUp: false, rows: [] };
  }
}

/** Group names for the record (from the WhatsApp instance), filled where missing. */
export async function nameGroups(): Promise<number> {
  const clean = (v: string | undefined) => (v || '').replace(/^["']|["']$/g, '').trim();
  const key = clean(process.env.EVOLUTION_API_KEY);
  if (!key) return 0;
  const base = (clean(process.env.EVOLUTION_URL) || 'http://192.168.1.190:6026').replace(/\/+$/, '');
  const inst = clean(process.env.EVOLUTION_INSTANCE) || 'reminder-bot';
  const res = await fetch(`${base}/group/fetchAllGroups/${encodeURIComponent(inst)}?getParticipants=false`, { headers: { apikey: key }, signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!res?.ok) return 0;
  const groups = (await res.json().catch(() => [])) as { id?: string; subject?: string }[];
  let n = 0;
  for (const g of groups) if (g.id && g.subject) n += await prisma.$executeRaw(Prisma.sql`UPDATE wa_messages SET chat_name = ${g.subject} WHERE chat_jid = ${g.id} AND chat_name IS DISTINCT FROM ${g.subject}`).catch(() => 0);
  return n;
}

/** Messages stored on the WhatsApp server itself, newest first (a chat, or all chats). Throws when it cannot be read. */
export async function serverMessages(o: { chatJid?: string; page?: number; size?: number; by?: WaSender } = {}): Promise<unknown[]> {
  const clean = (v: string | undefined) => (v || '').replace(/^["']|["']$/g, '').trim();
  if (o.by?.own && !o.chatJid) throw new Error("Puja's own chats are never read as a whole – name the chat.");
  const key = o.by?.key ?? clean(process.env.EVOLUTION_API_KEY);
  if (!key) throw new Error('EVOLUTION_API_KEY is not on the server.');
  const base = (clean(process.env.EVOLUTION_URL) || 'http://192.168.1.190:6026').replace(/\/+$/, '');
  const inst = o.by?.instance ?? (clean(process.env.EVOLUTION_INSTANCE) || 'reminder-bot');
  const size = o.size ?? 100;
  const res = await fetch(`${base}/chat/findMessages/${encodeURIComponent(inst)}`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify({ where: o.chatJid ? { key: { remoteJid: o.chatJid } } : {}, page: o.page ?? 1, offset: size, limit: size }), signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`WhatsApp server answered ${res.status} for the messages`);
  const j = (await res.json()) as unknown;
  const m = (j as { messages?: unknown })?.messages ?? j;
  const rows = Array.isArray(m) ? m : (m as { records?: unknown })?.records;
  if (!Array.isArray(rows)) throw new Error('WhatsApp server: no message list in the answer');
  return rows;
}

/**
 * Catch-up of the message record (25-12-2026: nothing that came in after 22-12 15:23 was recorded, so replies never closed
 * their items): the newest messages are read from the WhatsApp server itself until a page brings nothing new.
 */
export async function catchUpMessages(maxPages = 5): Promise<{ stored: number; replies: number; pages: number }> {
  let stored = 0;
  let replies = 0;
  let pages = 0;
  for (let page = 1; page <= maxPages; page++) {
    const rows = await serverMessages({ page });
    pages = page;
    if (!rows.length) break;
    const r = await recordWebhook({ data: rows });
    stored += r.stored;
    replies += r.replies;
    if (!r.stored) break;
  }
  const own = await catchUpOwnNumber().catch(() => ({ stored: 0, replies: 0 }));
  stored += own.stored;
  replies += own.replies;
  if (stored) await nameGroups().catch(() => 0);
  return { stored, replies, pages };
}

/**
 * Replies to messages that went from Puja's own number (25-12-2026). Only the one-to-one chats of people the app itself
 * wrote to in the last 3 days are read, and only messages after the app's first message there – her other chats never.
 */
async function catchUpOwnNumber(): Promise<{ stored: number; replies: number }> {
  const by = pujaSender(process.env);
  if (!by) return { stored: 0, replies: 0 };
  const since = new Date(Date.now() - 3 * 86_400_000);
  const rows = await prisma.waOutbox.findMany({ where: { toNumber: { not: null }, sentAt: { gte: since } }, select: { toNumber: true, sentAt: true }, orderBy: { sentAt: 'asc' } });
  const first = new Map<string, Date>();
  for (const r of rows) {
    const n = (r.toNumber ?? '').replace(/\D/g, '').slice(-10);
    if (n.length === 10 && r.sentAt && !first.has(n)) first.set(n, r.sentAt);
  }
  let stored = 0;
  let replies = 0;
  for (const [n, at] of first) {
    const list = await serverMessages({ by, chatJid: `91${n}@s.whatsapp.net`, size: 30 }).catch(() => []);
    const data = list.filter((x) => { const m = parseEvolutionMessage(x); return !!m && !m.fromMe && !!m.sentAt && m.sentAt >= at; });
    if (!data.length) continue;
    const r = await recordWebhook({ data });
    stored += r.stored;
    replies += r.replies;
  }
  return { stored, replies };
}

/** Point the WhatsApp instance's webhook at the app (Admin › WhatsApp, "Connect message record"). */
export async function connectWebhook(appBase: string): Promise<string> {
  const clean = (v: string | undefined) => (v || '').replace(/^["']|["']$/g, '').trim();
  const key = clean(process.env.EVOLUTION_API_KEY);
  const token = clean(process.env.WA_WEBHOOK_TOKEN) || clean(process.env.N8N_API_KEY);
  if (!key) throw new Error('EVOLUTION_API_KEY is not on the server.');
  if (!token) throw new Error('WA_WEBHOOK_TOKEN (or N8N_API_KEY) is not on the server.');
  const base = (clean(process.env.EVOLUTION_URL) || 'http://192.168.1.190:6026').replace(/\/+$/, '');
  const inst = clean(process.env.EVOLUTION_INSTANCE) || 'reminder-bot';
  // The public address sits behind Cloudflare Access (blocks the WhatsApp server's posts) – the WhatsApp server runs on the
  // same machine as the app, so it posts to the app's own port (WA_WEBHOOK_BASE, default http://192.168.1.190:6011).
  const local = clean(process.env.WA_WEBHOOK_BASE) || 'http://192.168.1.190:6011';
  const url = `${(local || appBase).replace(/\/+$/, '')}/api/n8n/wa-webhook?token=${encodeURIComponent(token)}`;
  const body = { webhook: { enabled: true, url, byEvents: false, base64: false, events: ['MESSAGES_UPSERT', 'SEND_MESSAGE'] }, enabled: true, url, webhook_by_events: false, events: ['MESSAGES_UPSERT', 'SEND_MESSAGE'] };
  const res = await fetch(`${base}/webhook/set/${encodeURIComponent(inst)}`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: key }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`WhatsApp server answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return 'WhatsApp message record connected – every new message in and out is kept from now.';
}

/** Every message the app itself sends is kept in the record at send time too (the webhook may not echo own sends). */
export async function recordOwnSend(o: { messageId: string | null | undefined; chatJid: string; chatName?: string | null; body: string; outboxId?: number | null }) {
  if (!o.messageId) return;
  await prisma
    .$executeRaw(
      Prisma.sql`INSERT INTO wa_messages (message_id, chat_jid, chat_name, from_me, sender, sender_name, body, kind, outbox_id, sent_at)
        VALUES (${o.messageId}, ${o.chatJid}, ${o.chatName ?? null}, true, null, 'App (AI Team)', ${o.body.slice(0, 4000)}, 'text', ${o.outboxId ?? null}, now())
        ON CONFLICT (message_id, chat_jid) DO UPDATE SET outbox_id = COALESCE(wa_messages.outbox_id, EXCLUDED.outbox_id), chat_name = COALESCE(wa_messages.chat_name, EXCLUDED.chat_name)`,
    )
    .catch(() => null);
}
