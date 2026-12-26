import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isAdminRole } from '@/lib/auth/session';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { approvalRefText, approvedByLetter } from '@/lib/drawingmap/approvedRef';
import { isLaserClient } from '@/lib/orders/clientRef';
import { boolSetting, textSetting } from '@/lib/orderExec/settings';
import {
  AUTO_KINDS,
  DRAWING_FOLLOWUP_TEMPLATE,
  FOLLOWUP_CC,
  OPEN_FOLLOWUP,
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
  type FollowupFile,
  type FollowupItem,
  type FollowupKind,
  type FollowupStatus,
} from '@/lib/drawingmap/drawingFollowup';

// Drawing follow-up mails to the client (Puja 10-12-2026) – rows in drawing_followups (migration
// 20261216150000_drawing_followups), built daily by the scheduler job 'drawing-followups' from the library gaps (the
// linking rule of src/lib/drawingmap/approvedLink.ts), sent only by n8n (GET / POST /api/n8n/drawing-followups).

const sql = Prisma.sql;
const BY = 'Scheduler (automatic)';
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

interface Row {
  id: number;
  order_id: number;
  kind: FollowupKind;
  items: FollowupItem[];
  files: FollowupFile[];
  to_emails: string | null;
  cc_emails: string | null;
  recipients_source: string | null;
  recipients_edited: boolean;
  subject: string | null;
  body: string | null;
  status: FollowupStatus;
  pending_since: Date;
  send_count: number;
  last_sent_on: Date | null;
  sent_at: Date | null;
  next_due: Date | null;
  queued_on: Date | null;
  would_send_on: Date | null;
  message_id: string | null;
  thread_id: string | null;
  error: string | null;
  hold_reason: string | null;
  held_by_name: string | null;
  held_at: Date | null;
  closed_reason: string | null;
  created_at: Date;
}

async function log(tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown, userName: string, userId: number | null = null) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  await prisma.editLog.create({ data: { tableName, recordId, fieldName, oldValue: s(oldValue)?.slice(0, 4000) ?? null, newValue: (s(newValue) ?? '').slice(0, 5000), userId, userName } }).catch(() => undefined);
}

/** The table exists (migration 20261216150000_drawing_followups applied). */
export async function followupsReady(): Promise<boolean> {
  const r = await prisma.$queryRaw<{ ok: boolean }[]>(sql`SELECT to_regclass('drawing_followups') IS NOT NULL AS ok`).catch(() => [{ ok: false }]);
  return !!r[0]?.ok;
}

async function settings() {
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const s = await execSettings();
  return { autoSend: boolSetting(s, 'DRAWING_FOLLOWUP_AUTO_SEND'), sendTime: textSetting(s, 'DRAWING_FOLLOWUP_SEND_TIME') || '10:00', skip: String(s.CLIENT_REMIND_SKIP ?? '') };
}

// ---------------------------------------------------------------- gaps of an order

/**
 * What the client still has to send: NOT_AVAILABLE = marks whose approved drawing is neither on file nor approved by
 * letter and that have no file attached to confirm (grouped by drawing no., else "approved drawing / GA for <item>");
 * TO_CONFIRM = the client files attached "to confirm".
 */
export async function orderFollowupGaps(orderId: number): Promise<{ notAvailable: FollowupItem[]; toConfirm: FollowupFile[]; revalidate: FollowupItem[]; revalidateFiles: FollowupFile[] }> {
  const { approvedForOrderMarks, toConfirmFiles } = await import('./approvedLink');
  const [marks, tcf, poLines] = await Promise.all([
    approvedForOrderMarks(orderId),
    toConfirmFiles(orderId).catch(() => []),
    prisma.orderPoLine.findMany({ where: { orderId }, orderBy: { lineNo: 'asc' }, select: { description: true } }).catch(() => []),
  ]);
  const itemText = poLines.map((l) => l.description.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 3).join('; ').slice(0, 200) || null;
  const groups = new Map<string, FollowupItem>();
  // Puja 25-12-2026 (complete set): marks whose approved drawing we hold go in the same mail for re-validation.
  const reval = new Map<string, FollowupItem>();
  const revalFileIds = new Set<number>();
  for (const m of marks.values()) {
    const r = m.ref;
    if (r?.state === 'AVAILABLE' || approvedByLetter(r ? { ...r, ref: approvalRefText(r) } : null)) {
      const k = m.drawingNo ? drawingKey(m.drawingNo) : '';
      const g = reval.get(k) ?? { drawingNo: m.drawingNo, item: null, marks: [], purpose: 'REVALIDATE' as const };
      g.marks.push(m.markNo);
      reval.set(k, g);
      if (r?.fileId) revalFileIds.add(r.fileId);
      continue;
    }
    if (m.toConfirm.length) continue; // asked in the TO_CONFIRM mail
    const k = m.drawingNo ? drawingKey(m.drawingNo) : '';
    const g = groups.get(k) ?? { drawingNo: m.drawingNo, item: m.drawingNo ? null : itemText, marks: [] };
    g.marks.push(m.markNo);
    groups.set(k, g);
  }
  // A file validated against for some marks (grandfather of rule 210) is asked only while a mark of the BOM still needs it.
  const stillNeeded = new Set([...marks.values()].flatMap((m) => m.toConfirm.map((f) => f.fileId)));
  const asked = tcf.filter((t) => !t.confirmedMarks?.length || !marks.size || stillNeeded.has(t.fileId));
  const sizes = asked.length ? new Map((await prisma.drawingFile.findMany({ where: { id: { in: asked.map((t) => t.fileId) } }, select: { id: true, sizeBytes: true } })).map((f) => [f.id, f.sizeBytes])) : new Map<number, number | null>();
  // Our fabrication / part drawings already made for the marks without an approved drawing go for approval.
  const needMarks = [...groups.values()].flatMap((g) => g.marks);
  const ours = needMarks.length ? await prisma.generatedDrawing.findMany({ where: { orderId, markNo: { in: needMarks }, supersededAt: null }, select: { markNo: true, drawingNo: true } }).catch(() => []) : [];
  for (const g of groups.values()) {
    const nos = [...new Set(ours.filter((o) => o.markNo && g.marks.includes(o.markNo)).map((o) => o.drawingNo))];
    if (nos.length) g.ourDrawings = nos.slice(0, 6);
  }
  const rf = revalFileIds.size ? await prisma.drawingFile.findMany({ where: { id: { in: [...revalFileIds] } }, select: { id: true, fileName: true, sizeBytes: true } }) : [];
  return {
    revalidate: [...reval.values()].sort((a, b) => (a.drawingNo ?? '~').localeCompare(b.drawingNo ?? '~', undefined, { numeric: true })),
    revalidateFiles: rf.map((f) => ({ fileId: f.id, fileName: f.fileName, sizeBytes: f.sizeBytes, marks: [] })),
    notAvailable: [...groups.values()].sort((a, b) => (a.drawingNo ?? '~').localeCompare(b.drawingNo ?? '~', undefined, { numeric: true })),
    toConfirm: asked.map((t) => ({ fileId: t.fileId, fileName: t.fileName, sizeBytes: sizes.get(t.fileId) ?? null, marks: t.scope === 'ORDER' ? [] : t.marks.filter((mk) => !(t.confirmedMarks ?? []).includes(mk)) })),
  };
}

async function recipientsFor(orderId: number) {
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { client: true, contactEmail: true, docket: { select: { partyName: true } } } });
  const threads = await prisma.orderMailThread.findMany({ where: { orderId, removed: false }, select: { category: true, lastSender: true, participants: true, lastDate: true } });
  return pickFollowupRecipients({
    laserOrder: isLaserClient(o?.client || o?.docket?.partyName),
    threads: threads.map((t) => ({ category: t.category, lastSender: t.lastSender, participants: t.participants, lastDate: t.lastDate?.toISOString() ?? null })),
    contactEmail: o?.contactEmail ?? null,
  });
}

// ---------------------------------------------------------------- daily job

/**
 * Scheduler 'drawing-followups' (daily 09:30 IST): one row per open order + kind with something missing / to confirm,
 * refreshed (items, files, reminder no., "pending since") and due at DRAWING_FOLLOWUP_SEND_TIME today; closed the day
 * nothing is missing any more (or the order is no longer open). Queued for n8n only when the switch is on AND the mail
 * text is approved AND there is a To address; else DRAFT with "would send" logged once a day.
 */
export async function runDrawingFollowups(by = BY, now = new Date()) {
  if (!(await followupsReady())) return { note: 'Migration 20261216150000_drawing_followups not applied – nothing built.' };
  const s = await settings();
  const today = istDate(now);
  const { openOrders } = await import('@/modules/orderExec/server/common');
  const orders = await openOrders();
  const openIds = new Set(orders.map((o) => o.id));
  const rows = await prisma.$queryRaw<Row[]>(sql`SELECT * FROM drawing_followups WHERE status <> 'CLOSED'`);
  const byKey = new Map(rows.map((r) => [`${r.order_id}|${r.kind}`, r]));
  const out = { orders: orders.length, created: 0, refreshed: 0, closed: 0, queued: 0, wouldSend: 0, held: 0, noRecipient: 0 };

  // Orders no longer open: their rows close.
  for (const r of rows.filter((x) => !openIds.has(x.order_id))) {
    await prisma.$executeRaw(sql`UPDATE drawing_followups SET status = 'CLOSED', closed_reason = 'Order no longer open', closed_at = now(), updated_at = now() WHERE id = ${r.id}`);
    await log('drawing_followups', r.id, 'status', r.status, 'CLOSED – order no longer open', by);
    out.closed++;
  }

  for (const o of orders) {
    let gaps: Awaited<ReturnType<typeof orderFollowupGaps>>;
    try {
      gaps = await orderFollowupGaps(o.id);
    } catch (e) {
      console.error('[drawing follow-ups] gaps', o.id, e);
      continue;
    }
    const rec = await recipientsFor(o.id);
    for (const kind of ['NOT_AVAILABLE', 'TO_CONFIRM'] as FollowupKind[]) {
      const cur = byKey.get(`${o.id}|${kind}`) ?? null;
      // Puja 25-12-2026: the mail goes only for a gap, but then carries the complete set (re-validation part included).
      const hasGap = kind === 'NOT_AVAILABLE' ? gaps.notAvailable.length > 0 : gaps.toConfirm.length > 0;
      const items = kind === 'NOT_AVAILABLE' ? (hasGap ? [...gaps.notAvailable, ...gaps.revalidate] : []) : [];
      const files = kind === 'TO_CONFIRM' ? gaps.toConfirm : hasGap ? gaps.revalidateFiles : [];
      const to = cur?.recipients_edited ? (cur.to_emails ?? '') : rec.to.join(', ');
      const d = followupDecision({
        gaps: hasGap,
        current: cur ? { status: cur.status, lastSentOn: ymd(cur.last_sent_on), queuedOn: ymd(cur.queued_on) } : null,
        autoSend: s.autoSend,
        templateApproved: DRAWING_FOLLOWUP_TEMPLATE.approved,
        hasTo: !!to.trim(),
        today,
        kind,
      });
      if (d.action === 'NONE') {
        if (cur?.status === 'HELD') out.held++;
        continue;
      }
      if (d.action === 'CLOSE') {
        await prisma.$executeRaw(sql`UPDATE drawing_followups SET status = 'CLOSED', closed_reason = ${d.reason}, closed_at = now(), updated_at = now() WHERE id = ${cur!.id}`);
        await log('drawing_followups', cur!.id, 'status', cur!.status, `CLOSED – ${d.reason}`, by);
        out.closed++;
        continue;
      }
      const sentToday = cur ? ymd(cur.last_sent_on) === today : false;
      const nextDue = sentToday ? dueAt(addDays(today, 1), s.sendTime) : dueAt(today, s.sendTime);
      const cc = cur?.recipients_edited ? (cur.cc_emails ?? FOLLOWUP_CC.join(', ')) : FOLLOWUP_CC.join(', ');
      if (!to.trim()) out.noRecipient++;
      if (d.action === 'CREATE') {
        const [{ id }] = await prisma.$queryRaw<{ id: number }[]>(sql`
          INSERT INTO drawing_followups (order_id, kind, items, files, to_emails, cc_emails, recipients_source, status, pending_since, next_due, queued_on, queued_at, queued_by_name, would_send_on, template_version, created_by_name)
          VALUES (${o.id}, ${kind}, ${JSON.stringify(items)}::jsonb, ${JSON.stringify(files)}::jsonb, ${to || null}, ${cc}, ${rec.source}, ${d.status}, ${today}::date, ${nextDue},
                  ${d.status === 'QUEUED' ? today : null}::date, ${d.status === 'QUEUED' ? now : null}, ${d.status === 'QUEUED' ? by : null}, ${d.wouldSend ? today : null}::date, ${DRAWING_FOLLOWUP_TEMPLATE.version}, ${by})
          RETURNING id`);
        const m = followupMail({ id, kind, poNumber: o.po, client: o.client, items, files, pendingSince: today, today, reminderNo: 1 });
        await prisma.$executeRaw(sql`UPDATE drawing_followups SET subject = ${m.subject}, body = ${m.body} WHERE id = ${id}`);
        await log('drawing_followups', id, 'ALL_FIELDS', 'NONE (New Record)', { order: o.po, kind, status: d.status, to, items: items.length, files: files.length, note: d.wouldSend ? whyDraft(s.autoSend, !!to.trim(), kind) : 'queued for n8n' }, by);
        out.created++;
        if (d.status === 'QUEUED') out.queued++;
        else out.wouldSend++;
        continue;
      }
      // REFRESH
      const r = cur!;
      const since = ymd(r.pending_since) ?? today;
      const m = followupMail({ id: r.id, kind, poNumber: o.po, client: o.client, items, files, pendingSince: since, today, reminderNo: r.send_count + (sentToday ? 0 : 1) });
      const queuedNow = d.status === 'QUEUED' && r.status !== 'QUEUED';
      const firstWould = d.wouldSend && ymd(r.would_send_on) !== today;
      await prisma.$executeRaw(sql`
        UPDATE drawing_followups SET items = ${JSON.stringify(items)}::jsonb, files = ${JSON.stringify(files)}::jsonb, to_emails = ${to || null}, cc_emails = ${cc},
          recipients_source = ${r.recipients_edited ? r.recipients_source : rec.source}, subject = ${m.subject}, body = ${m.body}, status = ${d.status}, next_due = ${nextDue},
          queued_on = ${queuedNow ? today : ymd(r.queued_on)}::date, queued_at = CASE WHEN ${queuedNow} THEN now() ELSE queued_at END, queued_by_name = CASE WHEN ${queuedNow} THEN ${by} ELSE queued_by_name END,
          would_send_on = ${d.wouldSend ? today : ymd(r.would_send_on)}::date, template_version = ${DRAWING_FOLLOWUP_TEMPLATE.version}, updated_at = now()
        WHERE id = ${r.id}`);
      if (queuedNow || firstWould || r.status !== d.status)
        await log('drawing_followups', r.id, 'status', r.status, `${d.status} – ${queuedNow ? 'queued for n8n (due ' + s.sendTime + ' IST)' : d.wouldSend ? `would send (${whyDraft(s.autoSend, !!to.trim(), kind)})` : 'refreshed'}; ${items.length} item(s), ${files.length} file(s), pending ${pendingDays(since, today)} day(s)`, by);
      out.refreshed++;
      if (d.status === 'QUEUED') out.queued++;
      else if (d.wouldSend) out.wouldSend++;
    }
  }
  // Rule 265: send the due rows now (the first mail at once, reminders at the send time).
  const sent = await sendDueFollowups(now).catch((e: unknown) => ({ sent: 0, failed: 0, notes: [`send step: ${(e as Error).message}`] }));
  return { ...out, sent: sent.sent, sendFailed: sent.failed, sendNotes: sent.notes.slice(0, 30) };
}

const whyDraft = (autoSend: boolean, hasTo: boolean, kind: FollowupKind) =>
  !AUTO_KINDS.includes(kind) ? 'the client has sent this drawing – we check it ourselves, mailed only by Send' : !hasTo ? 'no client e-mail – add the recipient on the screen' : !autoSend ? 'DRAWING_FOLLOWUP_AUTO_SEND is off' : `mail text (${DRAWING_FOLLOWUP_TEMPLATE.version}) not approved by Puja yet`;

// ---------------------------------------------------------------- n8n

/**
 * Checked before EVERY mail (Puja 24-12-2026): the client's own mails are looked at first – a reply since we asked, or a
 * client without reminders (LCC), puts the row on Hold with the reason. Mails that cannot be read = nothing goes now.
 */
async function checkBeforeSend(r: Row & { po_number: string; client: string | null }, skip: string): Promise<{ hold?: string; wait?: string }> {
  const { mailDbConfigured, searchMailThreads } = await import('@/lib/mailDb');
  const laserOrder = isLaserClient(r.client);
  const base = { words: `${r.client ?? ''} ${r.po_number} ${r.to_emails ?? ''}`, skip, laserOrder, since: new Date(Math.max(r.created_at.getTime(), r.held_at?.getTime() ?? 0)).toISOString() };
  const first = holdBeforeSend({ ...base, mails: [] });
  if (first) return { hold: first };
  if (!mailDbConfigured()) return { wait: 'client mails cannot be read (mail archive not set up)' };
  try {
    const [mapped, tagged, byPo] = await Promise.all([
      prisma.orderMailThread.findMany({ where: { orderId: r.order_id, removed: false }, select: { subject: true, lastSender: true, lastDate: true } }),
      searchMailThreads(`CB-DRG-${r.id}`, 30),
      searchMailThreads(r.po_number, 30),
    ]);
    const tag = `[CB-DRG-${r.id}]`;
    const po = r.po_number.toUpperCase();
    const found = [...tagged.filter((t) => (t.subject ?? '').toUpperCase().includes(tag)), ...byPo.filter((t) => `${t.subject ?? ''} ${t.raw}`.toUpperCase().includes(po))];
    const why = holdBeforeSend({
      ...base,
      mails: [...mapped.map((m) => ({ subject: m.subject, lastSender: m.lastSender, lastDate: m.lastDate?.toISOString() ?? null })), ...found.map((t) => ({ subject: t.subject, lastSender: t.sender, lastDate: t.date && !Number.isNaN(Date.parse(t.date)) ? new Date(t.date).toISOString() : null }))],
    });
    return why ? { hold: why } : {};
  } catch (e) {
    return { wait: `client mails could not be read: ${(e as Error).message.slice(0, 160)}` };
  }
}

/** GET /api/n8n/drawing-followups: rows to send now (QUEUED, due today at the send time, not sent today). */
export async function followupMailsForN8n(origin: string, now = new Date()) {
  if (!(await followupsReady())) return { checked: [] as string[], mailbox: 'laser', mails: [], note: 'migration not applied' };
  const s = await settings();
  const rows = await prisma.$queryRaw<(Row & { po_number: string; client: string | null })[]>(sql`
    SELECT f.*, o.po_number, COALESCE(NULLIF(btrim(o.client), ''), d.party_name) AS client FROM drawing_followups f JOIN orders o ON o.id = f.order_id LEFT JOIN "docker-party-name" d ON d.id = o.docket_id WHERE f.status = 'QUEUED' AND f.to_emails IS NOT NULL AND btrim(f.to_emails) <> '' ORDER BY f.id LIMIT 50`);
  const due: typeof rows = [];
  const checked: string[] = [];
  for (const r of rows.filter((x) => isDue({ status: x.status, lastSentOn: ymd(x.last_sent_on), queuedOn: ymd(x.queued_on) }, now, s.sendTime))) {
    const c = await checkBeforeSend(r, s.skip);
    if (c.hold) {
      const n = await prisma.$executeRaw(sql`UPDATE drawing_followups SET status = 'HELD', hold_reason = ${c.hold.slice(0, 500)}, held_by_name = ${BY}, held_at = now(), updated_at = now() WHERE id = ${r.id} AND status = 'QUEUED'`);
      if (n) await log('drawing_followups', r.id, 'status', r.status, `HELD before sending: ${c.hold}`, BY);
      checked.push(`${r.po_number}: held – ${c.hold}`);
    } else if (c.wait) checked.push(`${r.po_number}: not sent – ${c.wait}`);
    else due.push(r);
  }
  return {
    checked,
    mailbox: 'laser',
    sendTime: s.sendTime,
    note: 'Send from Puja\'s Laser mailbox only, at or after the send time (IST), at most once a day per row; attach each attachments[].url (GET with x-api-key) and POST { followupId, status: "SENT", messageId, threadId } or { followupId, status: "FAILED", error }.',
    mails: due.map((r) => {
      const plan = attachPlan(r.files ?? []);
      const named = plan.named.length ? `\n\nToo large to attach (we will share them separately): ${plan.named.map((f) => f.fileName).join(', ')}.` : '';
      return {
        followupId: r.id,
        po: r.po_number,
        kind: r.kind,
        to: r.to_emails,
        cc: r.cc_emails,
        subject: r.subject,
        body: `${r.body ?? ''}${named}`,
        reminderNo: r.send_count + 1,
        // Puja 25-12-2026: a reminder goes as a reply in the thread of the first mail (n8n replies when threadId is set).
        threadId: r.thread_id ?? null,
        attachments: plan.attach.map((f) => ({ fileName: f.fileName, sizeBytes: f.sizeBytes, url: `${origin}/api/n8n/drawing-followups?row=${r.id}&file=${f.fileId}` })),
      };
    }),
  };
}

/**
 * Rule 265 (Puja 18-12-2026): the app sends the due QUEUED rows itself through the n8n webhook ceebuild-send-mail-laser
 * (Puja's Laser mailbox) – right after the rows are built, so a missing drawing is asked for at once. Each sent mail is
 * recorded through markFollowupFromN8n (once per row + IST day); a failure marks the row FAILED with the error.
 * Never from tests.
 */
export async function sendDueFollowups(now = new Date()): Promise<{ sent: number; failed: number; notes: string[] }> {
  const out = { sent: 0, failed: 0, notes: [] as string[] };
  if (process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test') return out;
  const { callN8n, n8nConfigured } = await import('@/lib/n8n');
  if (!n8nConfigured()) {
    out.notes.push('n8n not set up on this server – nothing sent');
    return out;
  }
  const { mails, checked } = await followupMailsForN8n('', now);
  out.notes.push(...checked);
  const { getObject } = await import('@/lib/s3');
  for (const m of mails) {
    try {
      const attachments: { fileName: string; mimeType: string; base64: string }[] = [];
      for (const a of m.attachments) {
        const fileId = Number(/file=(\d+)/.exec(a.url)?.[1] ?? 0);
        const f = fileId ? await followupFileForN8n(m.followupId, fileId) : null;
        const obj = f ? await getObject(f.s3Key).catch(() => null) : null;
        // The mail says "attached": without the file it does not go (AKS 24-12-2026: the file was no longer in the store).
        if (!f || !obj) throw new Error(`the file "${a.fileName}" cannot be opened – not sent`);
        attachments.push({ fileName: f.fileName, mimeType: f.mimeType ?? obj.contentType ?? 'application/octet-stream', base64: Buffer.from(obj.body).toString('base64') });
      }
      const res = await callN8n<{ ok?: boolean; messageId?: string; threadId?: string; error?: string }>(
        'ceebuild-send-mail-laser',
        { from: 'puja.agarwal@laserpowerinfra.com', mailbox: 'laser', to: String(m.to ?? '').split(/[,;\s]+/).filter(Boolean), cc: m.cc ?? '', subject: m.subject, body: m.body, attachments, threadId: m.threadId, ref: { kind: 'DRAWING_FOLLOWUP', followupId: m.followupId, po: m.po } },
        AbortSignal.timeout(120_000),
      );
      if (!res || res.ok === false) throw new Error(res?.error || 'n8n did not send');
      await markFollowupFromN8n({ followupId: m.followupId, status: 'SENT', messageId: res.messageId ?? '', threadId: res.threadId ?? '', from: 'puja.agarwal@laserpowerinfra.com' }, now);
      out.sent++;
      out.notes.push(`${m.po} (${m.kind}) → ${m.to}`);
    } catch (e) {
      await markFollowupFromN8n({ followupId: m.followupId, status: 'FAILED', error: (e as Error).message }, now).catch(() => null);
      out.failed++;
      out.notes.push(`${m.po}: not sent – ${(e as Error).message.slice(0, 200)}`);
    }
  }
  return out;
}

/** A file listed on a follow-up row (n8n downloads it to attach); any other file = null. */
export async function followupFileForN8n(rowId: number, fileId: number) {
  if (!(await followupsReady())) return null;
  const [r] = await prisma.$queryRaw<{ files: FollowupFile[] }[]>(sql`SELECT files FROM drawing_followups WHERE id = ${rowId} AND status <> 'CLOSED'`);
  if (!r || !(r.files ?? []).some((f) => f.fileId === fileId)) return null;
  return prisma.drawingFile.findUnique({ where: { id: fileId }, select: { s3Key: true, fileName: true, mimeType: true } });
}

/**
 * POST /api/n8n/drawing-followups: n8n confirms a mail sent (or failed). Idempotent per row + IST day (a second "sent"
 * the same day changes nothing). The thread is linked to the order (order_mail_threads, Drawings) so the client's reply
 * shows on the order; confirming the drawing no. stays a person's action.
 */
export async function markFollowupFromN8n(body: Record<string, unknown>, now = new Date()) {
  const id = Number(body.followupId ?? followupIdOf(String(body.subject ?? '')));
  if (!Number.isInteger(id) || id <= 0) throw new UserError('followupId is needed.');
  const status = String(body.status ?? 'SENT').toUpperCase();
  if (status !== 'SENT' && status !== 'FAILED') throw new UserError('status must be SENT or FAILED.');
  const from = String(body.from ?? '').trim().toLowerCase();
  if (from && /thepptsolution\.com$/.test(from)) throw new UserError('Drawing follow-ups go only from the Laser mailbox – not info@thepptsolution.com.');
  const [r] = await prisma.$queryRaw<Row[]>(sql`SELECT * FROM drawing_followups WHERE id = ${id}`);
  if (!r) throw new UserError(`Follow-up ${id} not found.`);
  const today = istDate(now);
  const who = 'n8n (automatic)';
  if (status === 'FAILED') {
    await prisma.$executeRaw(sql`UPDATE drawing_followups SET status = 'FAILED', error = ${String(body.error ?? 'not sent').slice(0, 500)}, updated_at = now() WHERE id = ${id} AND status = 'QUEUED'`);
    await log('drawing_followups', id, 'status', r.status, `FAILED: ${String(body.error ?? '')}`, who);
    return { followupId: id, status: 'FAILED' };
  }
  const messageId = String(body.messageId ?? '') || null;
  const threadId = String(body.threadId ?? '') || null;
  const ins = await prisma.$executeRaw(sql`
    INSERT INTO drawing_followup_sends (followup_id, sent_on, reminder_no, to_emails, subject, message_id, thread_id)
    VALUES (${id}, ${today}::date, ${r.send_count + 1}, ${r.to_emails}, ${r.subject}, ${messageId}, ${threadId}) ON CONFLICT (followup_id, sent_on) DO NOTHING`);
  if (!ins) return { followupId: id, status: 'SENT', unchanged: true };
  const s = await settings();
  await prisma.$executeRaw(sql`
    UPDATE drawing_followups SET status = CASE WHEN status = 'QUEUED' THEN 'SENT' ELSE status END, send_count = send_count + 1, last_sent_on = ${today}::date, sent_at = now(),
      next_due = ${dueAt(addDays(today, 1), s.sendTime)}, message_id = ${messageId}, thread_id = COALESCE(${threadId}, thread_id), error = NULL, updated_at = now()
    WHERE id = ${id}`);
  await log('drawing_followups', id, 'status', r.status, `SENT by n8n (Laser mailbox), reminder ${r.send_count + 1}${messageId ? `, message ${messageId}` : ''}`, who);
  if (threadId)
    await prisma.orderMailThread
      .upsert({
        where: { orderId_threadId: { orderId: r.order_id, threadId } },
        create: { orderId: r.order_id, threadId, subject: r.subject, category: 'Drawings', source: 'N8N', matchReason: 'DRG_FOLLOWUP', lastDate: now, lastSender: 'puja.agarwal@laserpowerinfra.com', createdByName: who },
        update: {},
      })
      .catch((e) => console.error('[drawing follow-ups] thread link', id, e));
  return { followupId: id, status: 'SENT' };
}

// ---------------------------------------------------------------- screen

export interface FollowupView {
  id: number;
  orderId: number;
  po: string;
  client: string | null;
  kind: FollowupKind;
  items: FollowupItem[];
  files: (FollowupFile & { href: string })[];
  to: string | null;
  cc: string | null;
  recipientsSource: string | null;
  canEditRecipients: boolean;
  subject: string | null;
  body: string | null;
  status: FollowupStatus;
  pendingSince: string;
  pendingDays: number;
  sendCount: number;
  lastSent: string | null;
  nextDue: string | null;
  overdue: boolean;
  holdReason: string | null;
  error: string | null;
  closedReason: string | null;
}

export async function listFollowups(opts: { all?: boolean } = {}, now = new Date()) {
  const s = await settings();
  if (!(await followupsReady())) return { ready: false, autoSend: s.autoSend, sendTime: s.sendTime, templateApproved: DRAWING_FOLLOWUP_TEMPLATE.approved, templateVersion: DRAWING_FOLLOWUP_TEMPLATE.version, rows: [] as FollowupView[] };
  const { CLIENT_LABEL_SQL } = await import('@/modules/orders/server/query');
  const rows = await prisma.$queryRaw<(Row & { po_number: string; client: string | null })[]>(sql`
    SELECT f.*, o.po_number, ${CLIENT_LABEL_SQL} AS client FROM drawing_followups f JOIN orders o ON o.id = f.order_id
    WHERE ${opts.all ? sql`TRUE` : sql`f.status <> 'CLOSED'`} ORDER BY (f.status = 'CLOSED'), f.pending_since, f.id LIMIT 500`);
  const today = istDate(now);
  const { fileLink } = await import('@/lib/drawingmap/links');
  return {
    ready: true,
    autoSend: s.autoSend,
    sendTime: s.sendTime,
    templateApproved: DRAWING_FOLLOWUP_TEMPLATE.approved,
    templateVersion: DRAWING_FOLLOWUP_TEMPLATE.version,
    rows: rows.map<FollowupView>((r) => {
      const since = ymd(r.pending_since) ?? today;
      return {
        id: r.id,
        orderId: r.order_id,
        po: r.po_number,
        client: r.client,
        kind: r.kind,
        items: r.items ?? [],
        files: (r.files ?? []).map((f) => ({ ...f, href: fileLink(f.fileId) })),
        to: r.to_emails,
        cc: r.cc_emails,
        recipientsSource: r.recipients_source,
        canEditRecipients: r.send_count === 0 && r.status !== 'CLOSED',
        subject: r.subject,
        body: r.body,
        status: r.status,
        pendingSince: since,
        pendingDays: pendingDays(since, today),
        sendCount: r.send_count,
        lastSent: ymd(r.last_sent_on),
        nextDue: r.next_due?.toISOString() ?? null,
        overdue: AUTO_KINDS.includes(r.kind) && OPEN_FOLLOWUP.includes(r.status) && r.status !== 'HELD' && ymd(r.last_sent_on) !== today && now.getTime() >= dueAt(today, s.sendTime).getTime(),
        holdReason: r.hold_reason,
        error: r.error,
        closedReason: r.closed_reason,
      };
    }),
  };
}

async function rowOf(id: number) {
  if (!(await followupsReady())) throw new UserError('The drawing follow-ups table is not there yet – apply migration 20261216150000_drawing_followups (set up by the app on its next start).');
  const [r] = await prisma.$queryRaw<Row[]>(sql`SELECT * FROM drawing_followups WHERE id = ${id}`);
  if (!r) throw new UserError('Follow-up not found.');
  return r;
}
const adminOnly = (u: AuthUser) => {
  if (!isAdminRole(u.role)) throw new UserError('Only an Admin sends, holds or closes drawing follow-ups.');
};

/** Send (Admin): DRAFT / FAILED -> QUEUED for today; n8n sends it at / after the send time, once a day. */
export async function sendFollowup(id: number, user: AuthUser, now = new Date()) {
  adminOnly(user);
  const r = await rowOf(id);
  if (!['DRAFT', 'FAILED', 'SENT'].includes(r.status)) throw new UserError(`This follow-up is ${r.status.toLowerCase()}.`);
  const today = istDate(now);
  if (ymd(r.last_sent_on) === today) throw new UserError('Already sent today – the next reminder goes tomorrow.');
  if (!r.to_emails?.trim()) throw new UserError('Add the client e-mail (To) first.');
  const s = await settings();
  await prisma.$executeRaw(sql`UPDATE drawing_followups SET status = 'QUEUED', queued_on = ${today}::date, queued_at = now(), queued_by_name = ${user.name}, next_due = ${dueAt(today, s.sendTime)}, error = NULL, updated_at = now() WHERE id = ${id}`);
  await log('drawing_followups', id, 'status', r.status, `QUEUED by ${user.name} – n8n sends it at / after ${s.sendTime} IST (Laser mailbox)`, user.name, user.id);
  return `Queued – n8n sends it from the Laser mailbox at / after ${s.sendTime} IST today.`;
}

/** Hold (Admin, reason): no reminders until resumed. */
export async function holdFollowup(id: number, reason: unknown, user: AuthUser) {
  adminOnly(user);
  const why = String(reason ?? '').trim().slice(0, 500);
  if (why.length < 5) throw new UserError('Give the reason for the hold.');
  const r = await rowOf(id);
  if (r.status === 'CLOSED') throw new UserError('This follow-up is closed.');
  await prisma.$executeRaw(sql`UPDATE drawing_followups SET status = 'HELD', hold_reason = ${why}, held_by_name = ${user.name}, held_at = now(), updated_at = now() WHERE id = ${id}`);
  await log('drawing_followups', id, 'status', r.status, `HELD by ${user.name}: ${why}`, user.name, user.id);
  return 'On hold – no reminders until resumed.';
}

/** Resume a held row (Admin): back to DRAFT; the daily job queues it when the switch allows. */
export async function resumeFollowup(id: number, user: AuthUser) {
  adminOnly(user);
  const r = await rowOf(id);
  if (r.status !== 'HELD') throw new UserError('Only a held follow-up can be resumed.');
  await prisma.$executeRaw(sql`UPDATE drawing_followups SET status = 'DRAFT', hold_reason = NULL, updated_at = now() WHERE id = ${id}`);
  await log('drawing_followups', id, 'status', 'HELD', `DRAFT – resumed by ${user.name}`, user.name, user.id);
  return 'Resumed.';
}

/** Close (Admin, reason) – e.g. drawings received outside the app. The daily job opens a new row if gaps remain. */
export async function closeFollowup(id: number, reason: unknown, user: AuthUser) {
  adminOnly(user);
  const why = String(reason ?? '').trim().slice(0, 500);
  if (why.length < 5) throw new UserError('Give the reason for closing.');
  const r = await rowOf(id);
  if (r.status === 'CLOSED') return 'Already closed.';
  await prisma.$executeRaw(sql`UPDATE drawing_followups SET status = 'CLOSED', closed_reason = ${`Closed by ${user.name}: ${why}`}, closed_at = now(), updated_at = now() WHERE id = ${id}`);
  await log('drawing_followups', id, 'status', r.status, `CLOSED by ${user.name}: ${why}`, user.name, user.id);
  return 'Closed.';
}

/** Recipients typed on the screen (Admin, before the first send); the daily job keeps them. */
export async function setFollowupRecipients(id: number, input: { to?: unknown; cc?: unknown }, user: AuthUser) {
  adminOnly(user);
  const r = await rowOf(id);
  if (r.send_count > 0) throw new UserError('Recipients can be changed only before the first send.');
  const list = (v: unknown) => [...new Set(String(v ?? '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  const to = list(input.to);
  const cc = list(input.cc);
  const bad = [...to, ...cc].filter((e) => !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e));
  if (bad.length) throw new UserError(`Not an e-mail address: ${bad.join(', ')}`);
  if (!to.length) throw new UserError('Give at least one To address.');
  await prisma.$executeRaw(sql`UPDATE drawing_followups SET to_emails = ${to.join(', ')}, cc_emails = ${cc.join(', ') || null}, recipients_edited = TRUE, recipients_source = ${`typed by ${user.name}`}, updated_at = now() WHERE id = ${id}`);
  await log('drawing_followups', id, 'recipients', { to: r.to_emails, cc: r.cc_emails }, { to, cc }, user.name, user.id);
  return 'Recipients saved.';
}

/** Cockpit "Needs you today": open follow-ups not sent today after the send time (overdue). */
export async function overdueFollowups(now = new Date()) {
  const l = await listFollowups({}, now);
  return l.rows.filter((r) => r.overdue);
}
