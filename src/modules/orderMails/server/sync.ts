import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { numSetting, type SettingsMap } from '@/lib/orderExec/settings';
import { execSettings } from '@/modules/orderExec/server/common';
import { orderMcEntries } from '@/modules/orders/server/mfgClearance';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { poNoKey, poNoKeySql } from '@/lib/orders/poNumber';
import type { McEntry } from '@/lib/orders/mfgClearance';
import { addressesOf, domainOf, gmailThreadIdFrom, gmailThreadLink, isClientDomain } from '@/lib/orders/mailThreads';
import { hitsText, mailJobAlert, scoreThread, sharedKeys, subjectKey, type MatchConfig, type MatchOrder, type OrderScore } from '@/lib/orders/mailSync';
import { upsertThreadRow, type ArchiveThreadInput } from './index';

// Mail -> order sync (rule 230, Puja 11-12-2026). Threads from n8n (POST /api/n8n/order-mail-threads) and from the app's
// own job (order-mail-sync, mail archive through the email portal) are scored against every open order: one clear
// order with its PO / MC / docket no. = linked at once (edit_logs, reason); several orders or words only = "Mails to
// confirm" (order_mail_candidates) for a person: Confirm / Choose order / Not an order mail – all logged. A thread
// removed from an order by hand is never added back to it; a "Not an order mail" thread is never raised again.

const sql = Prisma.sql;
const DOMAIN_WINDOW_DAYS = 180;
const STRONG_SRC = new Set(['PO', 'DOCKET', 'MC', 'ALIAS', 'MANUAL', 'SEED', 'CONFIRMED']);
export const SYNC_USER = { id: 0, username: 'system', name: 'system: mail sync', role: 'User' } as unknown as AuthUser;
const toDate = (v: unknown) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

/** A raw-SQL table of migration 20261219100000_order_mail_sync is there. */
export async function syncTableReady(table: 'order_mail_candidates' | 'order_mail_files' | 'bom_revision_checks'): Promise<boolean> {
  const r = await prisma.$queryRaw<{ t: string | null }[]>(sql`SELECT to_regclass(${table})::text AS t`).catch(() => [{ t: null }]);
  return !!r[0]?.t;
}

export function matchConfig(s: SettingsMap): MatchConfig {
  return { autoScore: numSetting(s, 'MAIL_MATCH_AUTO_SCORE'), margin: numSetting(s, 'MAIL_MATCH_MARGIN'), minScore: numSetting(s, 'MAIL_MATCH_MIN_SCORE') };
}

/** Match facts of every open order (not cancelled / superseded / supply history): ids, words, domains, linked subjects. */
export async function loadMatchOrders(): Promise<MatchOrder[]> {
  const orders = await prisma.order.findMany({
    where: { cancelStatus: null },
    select: {
      id: true,
      poNumber: true,
      docketNo: true,
      project: true,
      scheme: true,
      endClient: true,
      client: true,
      state: true,
      deliveryAddress: true,
      poDate: true,
      contactEmail: true,
      docket: { select: { utility: true, partyName: true } },
      poLines: { select: { description: true } },
    },
    orderBy: { id: 'asc' },
  });
  const ids = orders.map((o) => o.id);
  const [aliases, mcs, mapped] = await Promise.all([
    prisma.$queryRaw<{ order_id: number; alias: string }[]>(sql`SELECT order_id, alias FROM order_ref_aliases`).catch(() => []),
    orderMcEntries(ids).catch(() => new Map<number, McEntry[]>()),
    prisma.orderMailThread.findMany({ where: { orderId: { in: ids }, removed: false }, select: { orderId: true, participants: true, matchReason: true, source: true, subject: true } }),
  ]);
  const aliasOf = new Map<number, string[]>();
  for (const a of aliases) aliasOf.set(a.order_id, [...(aliasOf.get(a.order_id) ?? []), a.alias]);
  const domains = new Map<number, Set<string>>();
  const subjects = new Map<number, Set<string>>();
  for (const m of mapped) {
    const strong = (m.matchReason ?? '').split(',').some((r) => STRONG_SRC.has(r)) || m.source === 'MANUAL' || m.source === 'SEED';
    if (!strong) continue;
    const set = domains.get(m.orderId) ?? new Set<string>();
    for (const a of addressesOf(m.participants)) if (isClientDomain(domainOf(a))) set.add(domainOf(a));
    domains.set(m.orderId, set);
    const k = subjectKey(m.subject);
    if (k.length >= 20) subjects.set(m.orderId, (subjects.get(m.orderId) ?? new Set()).add(k));
  }
  return orders.map((o) => {
    const set = domains.get(o.id) ?? new Set<string>();
    for (const a of addressesOf(o.contactEmail)) if (isClientDomain(domainOf(a))) set.add(domainOf(a));
    const mc = (mcs.get(o.id) ?? []).filter((e) => e.mcNo && e.status !== 'DISMISSED').map((e) => e.mcNo as string);
    return {
      orderId: o.id,
      poNumber: o.poNumber,
      aliases: (aliasOf.get(o.id) ?? []).filter((a) => poNoKey(a) !== poNoKey(o.poNumber)),
      mcNos: [...new Set(mc)],
      docketNo: o.docketNo,
      project: o.project,
      utilityText: [o.endClient, o.docket?.utility, o.client, o.project, o.scheme].filter(Boolean).join(' '),
      placeText: [o.project, o.scheme, o.endClient, o.deliveryAddress].filter(Boolean).join(' '),
      state: o.state,
      itemText: o.poLines.map((l) => l.description).join(' '),
      domains: [...set],
      since: new Date(o.poDate.getTime() - DOMAIN_WINDOW_DAYS * 86400_000),
      linkedSubjects: [...(subjects.get(o.id) ?? [])],
    };
  });
}

export interface RouteSummary {
  threads: number;
  matched: number;
  inserted: number;
  updated: number;
  keptRemoved: number;
  byOrder: Record<number, number>;
  /** Linked at once (one clear order). */
  autoLinked: number;
  /** Put on (or refreshed in) "Mails to confirm". */
  toConfirm: number;
  /** "Not an order mail" earlier – left alone. */
  notOrder: number;
  /** Nothing of an open order in the mail. */
  none: number;
  /** "Mails to confirm" table missing (migration not applied): candidates not stored. */
  candidatesNotStored: number;
}

type Cand = { orderId: number; poNumber: string; client: string | null; score: number; strong: boolean; reasons: string };

async function upsertCandidate(t: ArchiveThreadInput & { threadId: string }, cands: Cand[], why: string, source: string) {
  const participants = addressesOf(t.sender, t.to, t.cc).join(', ').slice(0, 4000) || null;
  await prisma.$executeRaw(sql`
    INSERT INTO order_mail_candidates (thread_id, subject, sender, participants, first_date, last_date, msg_count, file_names, candidates, why, source)
    VALUES (${t.threadId}, ${t.subject ? String(t.subject).slice(0, 500) : null}, ${t.sender ? String(t.sender).slice(0, 300) : null}, ${participants},
      ${toDate(t.firstDate)}, ${toDate(t.date)}, ${t.msgCount == null ? null : Number(t.msgCount) || null}, ${(t.fileNames ?? []).join(' | ').slice(0, 2000) || null},
      ${JSON.stringify(cands)}::jsonb, ${why.slice(0, 500)}, ${source})
    ON CONFLICT (thread_id) DO UPDATE SET
      subject = coalesce(EXCLUDED.subject, order_mail_candidates.subject),
      sender = coalesce(EXCLUDED.sender, order_mail_candidates.sender),
      participants = coalesce(EXCLUDED.participants, order_mail_candidates.participants),
      last_date = greatest(EXCLUDED.last_date, order_mail_candidates.last_date),
      msg_count = coalesce(EXCLUDED.msg_count, order_mail_candidates.msg_count),
      file_names = coalesce(EXCLUDED.file_names, order_mail_candidates.file_names),
      candidates = CASE WHEN order_mail_candidates.status = 'PENDING' THEN EXCLUDED.candidates ELSE order_mail_candidates.candidates END,
      why = CASE WHEN order_mail_candidates.status = 'PENDING' THEN EXCLUDED.why ELSE order_mail_candidates.why END,
      updated_at = now()`);
}

/**
 * Score every thread against the open orders and act: a thread already on an order is refreshed there (and linked to
 * one more order only when that order is the one clear match); AUTO = linked + logged; CONFIRM = "Mails to confirm".
 * The attachments of every new link are filed in the background (files.ts).
 */
export async function routeThreads(inputs: ArchiveThreadInput[], opts: { source: string; by: string }): Promise<RouteSummary> {
  const sum: RouteSummary = { threads: 0, matched: 0, inserted: 0, updated: 0, keptRemoved: 0, byOrder: {}, autoLinked: 0, toConfirm: 0, notOrder: 0, none: 0, candidatesNotStored: 0 };
  const list = inputs.map((t) => ({ ...t, threadId: gmailThreadIdFrom(String(t?.threadId ?? '')) ?? '' })).filter((t) => t.threadId);
  if (!list.length) return sum;
  const [orders, s, candReady] = await Promise.all([loadMatchOrders(), execSettings(), syncTableReady('order_mail_candidates')]);
  const cfg = matchConfig(s);
  const shared = sharedKeys(orders);
  const byId = new Map(orders.map((o) => [o.orderId, o]));
  const ids = [...new Set(list.map((t) => t.threadId))];
  const links = await prisma.orderMailThread.findMany({ where: { threadId: { in: ids } }, select: { id: true, orderId: true, threadId: true, removed: true } });
  const decided = candReady
    ? await prisma.$queryRaw<{ thread_id: string; status: string }[]>(sql`SELECT thread_id, status FROM order_mail_candidates WHERE thread_id IN (${Prisma.join(ids)})`).catch(() => [])
    : [];
  const status = new Map(decided.map((d) => [d.thread_id, d.status]));
  const labels = new Map(
    (await prisma.order.findMany({ where: { id: { in: orders.map((o) => o.orderId) } }, select: { id: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, docket: { select: { partyName: true } } } })).map((o) => [o.id, orderClientLabel(o)]),
  );
  const newLinks: { orderId: number; threadId: string }[] = [];
  for (const t of list) {
    sum.threads++;
    const mine = links.filter((l) => l.threadId === t.threadId);
    const active = mine.filter((l) => !l.removed);
    const removedFrom = new Set(mine.filter((l) => l.removed).map((l) => l.orderId));
    for (const l of active) {
      const r = await upsertThreadRow(l.orderId, t, [], opts.source, opts.by);
      if (r !== 'removed') sum.updated++;
    }
    if (status.get(t.threadId) === 'NOT_ORDER') {
      sum.notOrder++;
      continue;
    }
    const outcome = scoreThread(
      { threadId: t.threadId, subject: t.subject ?? null, text: String(t.text ?? ''), fileNames: t.fileNames ?? [], participants: addressesOf(t.sender, t.to, t.cc), lastDate: toDate(t.date) },
      orders.filter((o) => !removedFrom.has(o.orderId)),
      cfg,
      { shared },
    );
    if (outcome.kind === 'AUTO' && !active.some((l) => l.orderId === outcome.link.orderId)) {
      const reasons = [...new Set(outcome.link.hits.map((h) => h.reason))];
      const r = await upsertThreadRow(outcome.link.orderId, t, reasons, opts.source, opts.by);
      if (r === 'removed') {
        sum.keptRemoved++;
        continue;
      }
      sum[r]++;
      sum.matched++;
      sum.autoLinked++;
      sum.byOrder[outcome.link.orderId] = (sum.byOrder[outcome.link.orderId] ?? 0) + 1;
      newLinks.push({ orderId: outcome.link.orderId, threadId: t.threadId });
      const row = await prisma.orderMailThread.findUnique({ where: { orderId_threadId: { orderId: outcome.link.orderId, threadId: t.threadId } }, select: { id: true } });
      if (row)
        await prisma.editLog.create({
          data: { tableName: 'order_mail_threads', recordId: row.id, fieldName: 'AUTO_LINK', oldValue: null, newValue: `PO ${byId.get(outcome.link.orderId)?.poNumber ?? outcome.link.orderId} – score ${outcome.link.score}: ${outcome.why}`.slice(0, 5000), userId: null, userName: opts.by },
        });
      // A thread waiting in "Mails to confirm" that now names its order is settled by the rule.
      if (candReady && status.get(t.threadId) === 'PENDING')
        await prisma.$executeRaw(sql`UPDATE order_mail_candidates SET status = 'CONFIRMED', order_id = ${outcome.link.orderId}, decided_by_name = 'Auto (rule)', decided_at = now(), decision_note = ${`linked by rule: ${outcome.why}`.slice(0, 500)}, updated_at = now() WHERE thread_id = ${t.threadId} AND status = 'PENDING'`);
      continue;
    }
    if (active.length) {
      // Already on its order(s) (linked on the order page / by n8n with the order): nothing to confirm any more.
      if (candReady && status.get(t.threadId) === 'PENDING')
        await prisma.$executeRaw(sql`UPDATE order_mail_candidates SET status = 'CONFIRMED', order_id = ${active[0].orderId}, decided_by_name = 'Linked on the order', decided_at = now(), updated_at = now() WHERE thread_id = ${t.threadId} AND status = 'PENDING'`);
      continue;
    }
    if (outcome.kind === 'CONFIRM') {
      if (!candReady) {
        sum.candidatesNotStored++;
        continue;
      }
      if (status.get(t.threadId) === 'CONFIRMED') continue;
      const cands: Cand[] = outcome.candidates.map((c: OrderScore) => ({ orderId: c.orderId, poNumber: byId.get(c.orderId)?.poNumber ?? String(c.orderId), client: labels.get(c.orderId) ?? null, score: c.score, strong: c.strong, reasons: hitsText(c.hits) }));
      await upsertCandidate(t, cands, outcome.why, opts.source);
      sum.toConfirm++;
      continue;
    }
    sum.none++;
  }
  // Attachments of the new links: filed in the background (never blocks the mapping answer to n8n).
  if (newLinks.length) {
    void import('./files')
      .then(async ({ fileThreadAttachments }) => {
        for (const orderId of new Set(newLinks.map((l) => l.orderId)))
          await fileThreadAttachments(orderId, newLinks.filter((l) => l.orderId === orderId).map((l) => l.threadId)).catch((e) => console.warn(`[mail sync] files of order ${orderId}: ${(e as Error).message}`));
      })
      .catch(() => undefined);
  }
  return sum;
}

// ------------------------------------------------------------------ Mails to confirm

export interface MailCandidateRow {
  id: number;
  threadId: string;
  link: string;
  subject: string | null;
  sender: string | null;
  lastDate: string | null;
  msgCount: number | null;
  fileNames: string | null;
  why: string | null;
  candidates: Cand[];
  status: string;
  orderId: number | null;
  poNumber: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

/** A waiting thread linked meanwhile on the order (pasted link, n8n with orderId) is no longer "to confirm" (list = tile). */
const NOT_LINKED = sql`NOT EXISTS (SELECT 1 FROM order_mail_threads t WHERE t.thread_id = c.thread_id AND NOT t.removed)`;

/** "Mails to confirm": PENDING (default) or the decided ones. ready=false = migration not applied yet. */
export async function listMailCandidates(view: 'PENDING' | 'DECIDED' = 'PENDING'): Promise<{ ready: boolean; rows: MailCandidateRow[] }> {
  if (!(await syncTableReady('order_mail_candidates'))) return { ready: false, rows: [] };
  const rows = await prisma.$queryRaw<
    { id: number; thread_id: string; subject: string | null; sender: string | null; last_date: Date | null; msg_count: number | null; file_names: string | null; why: string | null; candidates: Cand[] | null; status: string; order_id: number | null; po_number: string | null; decided_by_name: string | null; decided_at: Date | null; decision_note: string | null }[]
  >(sql`SELECT c.id, c.thread_id, c.subject, c.sender, c.last_date, c.msg_count, c.file_names, c.why, c.candidates, c.status, c.order_id, o.po_number,
      c.decided_by_name, c.decided_at, c.decision_note
    FROM order_mail_candidates c LEFT JOIN orders o ON o.id = c.order_id
    WHERE ${view === 'PENDING' ? sql`c.status = 'PENDING' AND ${NOT_LINKED}` : sql`c.status <> 'PENDING'`}
    ORDER BY ${view === 'PENDING' ? sql`c.last_date DESC NULLS LAST, c.id DESC` : sql`c.decided_at DESC NULLS LAST, c.id DESC`} LIMIT 500`);
  return {
    ready: true,
    rows: rows.map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      link: gmailThreadLink(r.thread_id),
      subject: r.subject,
      sender: r.sender,
      lastDate: r.last_date ? r.last_date.toISOString() : null,
      msgCount: r.msg_count,
      fileNames: r.file_names,
      why: r.why,
      candidates: Array.isArray(r.candidates) ? r.candidates : [],
      status: r.status,
      orderId: r.order_id,
      poNumber: r.po_number,
      decidedByName: r.decided_by_name,
      decidedAt: r.decided_at ? r.decided_at.toISOString() : null,
      decisionNote: r.decision_note,
    })),
  };
}

/** Count for the Home tile; null = not available (migration not applied / query failed) – never a false 0. */
export async function mailCandidateCount(): Promise<number | null> {
  if (!(await syncTableReady('order_mail_candidates'))) return null;
  const r = await prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM order_mail_candidates c WHERE c.status = 'PENDING' AND ${NOT_LINKED}`).catch(() => null);
  return r ? (r[0]?.n ?? 0) : null;
}

async function candidateRow(id: number) {
  if (!(await syncTableReady('order_mail_candidates'))) throw new UserError('"Mails to confirm" needs migration 20261219100000_order_mail_sync.');
  const r = await prisma.$queryRaw<{ id: number; thread_id: string; subject: string | null; sender: string | null; participants: string | null; first_date: Date | null; last_date: Date | null; msg_count: number | null; status: string; candidates: Cand[] | null }[]>(
    sql`SELECT id, thread_id, subject, sender, participants, first_date, last_date, msg_count, status, candidates FROM order_mail_candidates WHERE id = ${id}`,
  );
  if (!r[0]) throw new UserError('Mail not found in "Mails to confirm".');
  return r[0];
}

const logCand = (id: number, field: string, oldValue: string | null, newValue: string | null, user: AuthUser) =>
  prisma.editLog.create({ data: { tableName: 'order_mail_candidates', recordId: id, fieldName: field, oldValue, newValue: newValue?.slice(0, 5000) ?? null, ...auditUser(user) } });

/**
 * Confirm / Choose order: the thread goes on the order (a person's link – a thread removed from that order by hand
 * comes back only this way), the row is CONFIRMED, edit_logs, and its attachments are filed. `orderId` or `poNumber`
 * (any open order, also one not among the candidates).
 */
export async function confirmMailCandidate(id: number, input: { orderId?: unknown; poNumber?: unknown; note?: unknown }, user: AuthUser): Promise<string> {
  const c = await candidateRow(id);
  if (c.status !== 'PENDING') throw new UserError(`This mail is already ${c.status === 'NOT_ORDER' ? 'marked "Not an order mail"' : 'confirmed'}.`);
  let orderId = Number(input.orderId);
  if (!(Number.isInteger(orderId) && orderId > 0)) {
    const key = poNoKey(String(input.poNumber ?? ''));
    if (key.length < 3) throw new UserError('Choose the order (or type its PO no.).');
    const hit = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM orders WHERE ${Prisma.raw(poNoKeySql('po_number'))} = ${key} LIMIT 2`);
    if (hit.length !== 1) throw new UserError(`No single order with PO no. ${String(input.poNumber)}.`);
    orderId = hit[0].id;
  }
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true } });
  if (!order) throw new UserError('Order not found.');
  const note = String(input.note ?? '').trim().slice(0, 500) || null;
  const t: ArchiveThreadInput = { threadId: c.thread_id, subject: c.subject, sender: c.sender, to: c.participants, date: c.last_date, firstDate: c.first_date, msgCount: c.msg_count };
  await upsertThreadRow(orderId, t, ['CONFIRMED'], 'MANUAL', user.name, { note });
  const cand = (c.candidates ?? []).find((x) => x.orderId === orderId);
  await prisma.$executeRaw(sql`UPDATE order_mail_candidates SET status = 'CONFIRMED', order_id = ${orderId}, decided_by_name = ${user.name}, decided_at = now(), decision_note = ${note ?? (cand ? `candidate: ${cand.reasons}` : 'order chosen by hand')}, updated_at = now() WHERE id = ${id}`);
  await logCand(id, 'status', 'PENDING', `CONFIRMED – PO ${order.poNumber}${cand ? ` (${cand.reasons})` : ' (chosen by hand)'}${note ? ` · ${note}` : ''}`, user);
  const row = await prisma.orderMailThread.findUnique({ where: { orderId_threadId: { orderId, threadId: c.thread_id } }, select: { id: true } });
  if (row) await prisma.editLog.create({ data: { tableName: 'order_mail_threads', recordId: row.id, fieldName: 'CONFIRMED_LINK', oldValue: null, newValue: `Mails to confirm #${id}: ${c.subject ?? c.thread_id}`.slice(0, 5000), ...auditUser(user) } });
  void import('./files')
    .then(({ fileThreadAttachments }) => fileThreadAttachments(orderId, [c.thread_id], { by: user.name }))
    .catch((e) => console.warn(`[mail sync] files after confirm #${id}: ${(e as Error).message}`));
  return `Mail linked to PO ${order.poNumber}; its attachments are being filed on the order.`;
}

/** Not an order mail: never raised again (reason needed, logged). */
export async function dismissMailCandidate(id: number, reasonRaw: unknown, user: AuthUser): Promise<string> {
  const reason = String(reasonRaw ?? '').trim().slice(0, 500);
  if (reason.length < 3) throw new UserError('Say why it is not an order mail.');
  const c = await candidateRow(id);
  if (c.status !== 'PENDING') throw new UserError('This mail is already decided.');
  await prisma.$executeRaw(sql`UPDATE order_mail_candidates SET status = 'NOT_ORDER', decided_by_name = ${user.name}, decided_at = now(), decision_note = ${reason}, updated_at = now() WHERE id = ${id}`);
  await logCand(id, 'status', 'PENDING', `NOT_ORDER: ${reason}`, user);
  return 'Marked "Not an order mail" – it will not be raised again.';
}

// ------------------------------------------------------------------ job run times ("Mail job not run for N h")

/** n8n called one of the order-mail endpoints: last run time on its scheduled_jobs row (kind EXTERNAL; made when missing). */
export async function recordMailJobRun(jobKey: 'order-mails' | 'order-mail-threads', result: string, status: 'OK' | 'ERROR' = 'OK') {
  const label = jobKey === 'order-mails' ? 'Order mail check (n8n + Gemini)' : 'Order mail threads (n8n mapping)';
  await prisma
    .$executeRaw(sql`INSERT INTO scheduled_jobs (job_key, label, kind, enabled, last_run_at, last_status, last_result)
      VALUES (${jobKey}, ${label}, 'EXTERNAL', FALSE, now(), ${status}, ${result.slice(0, 2000)})
      ON CONFLICT (job_key) DO UPDATE SET last_run_at = now(), last_status = EXCLUDED.last_status, last_result = EXCLUDED.last_result`)
    .catch((e) => console.warn(`[mail sync] run time of ${jobKey} not saved: ${(e as Error).message}`));
}

/**
 * The red line under "Mails checked …": the order-mail check (n8n) and the thread mapping (n8n workflow or the app's
 * order-mail-sync job, whichever ran last) older than exec_settings MAIL_JOB_STALE_HOURS. null = both ran in time.
 */
export async function orderMailJobAlert(): Promise<string | null> {
  const [s, rows] = await Promise.all([
    execSettings(),
    prisma.$queryRaw<{ job_key: string; last_run_at: Date | null; last_status: string | null }[]>(
      sql`SELECT job_key, last_run_at, last_status FROM scheduled_jobs WHERE job_key IN ('order-mails', 'order-mail-threads', 'order-mail-sync')`,
    ).catch(() => null),
  ]);
  if (!rows) return null;
  const at = (k: string) => rows.find((r) => r.job_key === k && r.last_status !== 'ERROR')?.last_run_at ?? null;
  const mapping = [at('order-mail-threads'), at('order-mail-sync')].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  return mailJobAlert(
    [
      { key: 'order-mails', label: 'Order mail check (n8n)', lastRunAt: at('order-mails') },
      { key: 'mapping', label: 'Thread mapping (n8n / app job)', lastRunAt: mapping },
    ],
    numSetting(s, 'MAIL_JOB_STALE_HOURS'),
  );
}

// ------------------------------------------------------------------ the app's job

/**
 * order-mail-sync (every 30 min): recent Ceebuild threads of the mail archive (email portal API) mapped to orders,
 * attachments of linked threads filed, pending BOM compares re-checked. Each step on its own – one failing never
 * stops the others; the result names each.
 */
export async function orderMailSyncJob() {
  const out: Record<string, unknown> = {};
  const s = await execSettings();
  try {
    const { mailDbConfigured, recentCeebuildThreads } = await import('@/lib/mailDb');
    if (!mailDbConfigured()) out.mapping = 'skipped – MAIL_API_URL not set (n8n maps the threads)';
    else {
      const days = Math.max(1, Math.min(30, numSetting(s, 'MAIL_MATCH_DAYS')));
      const threads = await recentCeebuildThreads(days, 500);
      const r = await routeThreads(
        threads.map((t) => ({ threadId: t.threadId, subject: t.subject, sender: t.sender, date: t.date, msgCount: t.msgCount, text: `${t.raw || t.text}\n${t.files.map((f) => f.name).join('\n')}`, fileNames: t.files.map((f) => f.name) })),
        { source: 'AUTO', by: 'system: order-mail-sync' },
      );
      out.mapping = { days, threads: r.threads, autoLinked: r.autoLinked, toConfirm: r.toConfirm, refreshed: r.updated, notOrder: r.notOrder, none: r.none, candidatesNotStored: r.candidatesNotStored };
    }
  } catch (e) {
    out.mapping = `failed: ${(e as Error).message}`;
  }
  try {
    const { fileAttachmentsAll } = await import('./files');
    out.files = await fileAttachmentsAll();
  } catch (e) {
    out.files = `failed: ${(e as Error).message}`;
  }
  try {
    const { recheckPendingRevisions } = await import('./bomRevision');
    out.bomRevision = await recheckPendingRevisions();
  } catch (e) {
    out.bomRevision = `failed: ${(e as Error).message}`;
  }
  return out;
}
