import 'server-only';
import { Prisma } from '@prisma/client';
import { staffHours } from '@/lib/rm/stockCheckMsg';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { sendWhatsApp } from '@/lib/whatsapp';
import { outboxStatusFor } from '@/lib/stores/inward';
import { wipNameForFactory, wipNamePos } from '@/lib/stores/wip';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { textSetting } from '@/lib/orderExec/settings';

export type Tx = Prisma.TransactionClient;
export type Db = Tx | typeof prisma;

export const num = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? null : Number(v));
export const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export const str = (v: unknown, max = 500) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};
export function reqStr(v: unknown, label: string, max = 500) {
  const s = str(v, max);
  if (!s) throw new UserError(`${label} is required.`);
  return s;
}
export function optNum(v: unknown, label: string, min = -1e12, max = 1e12): number | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n) || n < min || n > max) throw new UserError(`${label}: not a valid number.`);
  return n;
}
export function reqNum(v: unknown, label: string, min = -1e12, max = 1e12): number {
  const n = optNum(v, label, min, max);
  if (n === null) throw new UserError(`${label} is required.`);
  return n;
}
export function optInt(v: unknown, label: string, min = 0, max = 1e9): number | null {
  const n = optNum(v, label, min, max);
  if (n !== null && !Number.isInteger(n)) throw new UserError(`${label} must be a whole number.`);
  return n;
}
export function reqDate(v: unknown, label: string): Date {
  const s = String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new UserError(`${label} is required (yyyy-mm-dd).`);
  return new Date(s + 'T00:00:00Z');
}
export const optDate = (v: unknown, label: string) => (String(v ?? '').trim() ? reqDate(v, label) : null);

export function audit(db: Db, user: AuthUser | { name: string }, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  const who = 'id' in user ? auditUser(user as AuthUser) : { userName: user.name };
  return db.editLog.create({ data: { tableName, recordId, fieldName, oldValue: s(oldValue), newValue: s(newValue), ...who } });
}

/** Stores settings (single row id 1, created by the migration, re-created if missing). */
export async function getStoresSettings(db: Db = prisma) {
  const s = await db.storesSettings.findUnique({ where: { id: 1 } });
  return s ?? (await prisma.storesSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} }));
}
export type StoresSettingsRow = Awaited<ReturnType<typeof getStoresSettings>>;

/** Admin: settings change, every changed field in edit_logs. */
export async function updateStoresSettings(input: Record<string, unknown>, user: AuthUser) {
  const before = await getStoresSettings();
  const data: Prisma.StoresSettingsUpdateInput = {};
  const bool = (k: string) => input[k] === 'on' || input[k] === true || input[k] === 'true';
  data.receiptNoteAutoSend = bool('receiptNoteAutoSend');
  data.scrapVoiceAutoSend = bool('scrapVoiceAutoSend');
  // Puja 11-12-2026: no switch for reading mill TCs – always on, read on upload (stores_settings.tc_ai_enabled unused).
  data.scrapReadyThresholdKg = reqNum(input.scrapReadyThresholdKg, 'Scrap threshold (kg)', 1, 1e7);
  data.scrapVoiceWeekday = optInt(input.scrapVoiceWeekday, 'Voice note weekday', 0, 6) ?? 6;
  data.ownVehicleCapacityKg = reqNum(input.ownVehicleCapacityKg, 'Own vehicle capacity (kg)', 1, 1e6);
  data.weighbridgeTolPct = reqNum(input.weighbridgeTolPct, 'Weighbridge tolerance %', 0, 50);
  data.galvZincFallbackPct = optNum(input.galvZincFallbackPct, 'Zinc fallback %', 0, 50);
  data.mdWhatsapp = str(input.mdWhatsapp, 30);
  data.mdName = str(input.mdName, 100) ?? before.mdName;
  data.tcDefaultGrade = str(input.tcDefaultGrade, 20) ?? before.tcDefaultGrade;
  data.updatedByName = user.name;
  data.updatedAt = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.storesSettings.update({ where: { id: 1 }, data });
    const b = before as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(data)) {
      if (k === 'updatedAt' || k === 'updatedByName') continue;
      if (String(b[k] ?? '') === String(v ?? '')) continue;
      await audit(tx, user, 'stores_settings', 1, k, b[k], v);
    }
  });
}

/**
 * Store item names as the factory sees them (rule 241, Puja 11-12-2026): an old WIP / FG item name "(PO <po no.>)" shows
 * the works order no. "(WO-29)" instead – one read of the orders; other names unchanged.
 */
export async function factoryItemNamer(names: string[]): Promise<(name: string) => string> {
  const pos = wipNamePos(names);
  if (!pos.length) return (n) => n;
  const orders = await prisma.order.findMany({ where: { poNumber: { in: pos } }, select: { id: true, poNumber: true } }).catch(() => []);
  const wo = new Map(orders.map((o) => [o.poNumber.toUpperCase(), worksOrderNo(o.id)]));
  return (n) => wipNameForFactory(n, (po) => wo.get(po.toUpperCase()));
}

/** Client / party / project names that must never reach a vendor (customer master + the orders' names). */
export async function forbiddenNames(orderIds: number[]): Promise<string[]> {
  const [orders, customers] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { poNumber: true, client: true, endClient: true, project: true, docket: { select: { partyName: true } } } }),
    prisma.partyMaster.findMany({ where: { partyTypes: { has: 'Customer' } }, select: { name: true, aliases: { select: { alias: true } } } }),
  ]);
  return [...orders.flatMap((o) => [o.client, o.endClient, o.project, o.docket?.partyName, o.poNumber]), ...customers.flatMap((c) => [c.name, ...c.aliases.map((a) => a.alias)])].filter((x): x is string => !!x && x.trim().length >= 4);
}

/** Queue one WhatsApp message (status from the auto-send flag; nothing is sent here). */
export async function queueWa(db: Db, m: { kind: string; to: string | null; toName: string | null; body: string; lang?: string; refTable: string; refId: number; autoSend: boolean; byName: string; groupName?: string | null; attachmentKey?: string | null; attachmentName?: string | null }) {
  return db.waOutbox.create({
    data: { kind: m.kind, toNumber: m.to, toName: m.toName, body: m.body, lang: m.lang ?? 'en', refTable: m.refTable, refId: m.refId, status: outboxStatusFor(m.autoSend, m.to), createdByName: m.byName, groupName: m.groupName ?? null, attachmentKey: m.attachmentKey ?? null, attachmentName: m.attachmentName ?? null },
  });
}

/**
 * Send the queued WhatsApp messages of every trigger (Puja 20-12-2026, one outbox for the whole app): by the outbox rules
 * (src/lib/wa/outboxRules.ts) – staff hours (Mon–Sat 9–7, not holidays; Puja's number and urgent alerts any time),
 * never to the sending number; a SEPARATE numbered message per item, in the person's WhatsApp group (exec_settings
 * WA_GROUP_FACTORY / WA_GROUP_OFFICE) with the person tagged and their pending items listed; Puja and WA_PERSONAL_KINDS
 * go to the own number. HELD_AUTO_SEND_OFF rows are never sent. Scrap voice notes keep their own job.
 */
export async function flushOutbox(limit = 200, key?: string | null) {
  const { planFlush, digits } = await import('@/lib/wa/outboxRules');
  // 25-12-2026: replies are read from the WhatsApp server first – an answered item is closed before any reminder goes.
  await import('./waLog').then((m) => m.catchUpMessages()).catch((e: Error) => console.error('[wa catch-up]', e.message));
  await closeAndRemind().catch((e: Error) => console.error('[wa-outbox close/remind]', e.message));
  await import('@/modules/satya/server/offcutCutWa').then((m) => m.releaseOffcutQueue()).catch((e: Error) => console.error('[offcut cut release]', e.message));
  // Puja 21-12-2026 ("Pandeyji ko reminder wale msgs double double ja rahe hain, group mein bhi"): the outbox is flushed
  // by the 10-min scheduler AND by the n8n hooks (/api/n8n/wa-outbox, /api/n8n/whatsapp) – two runs at the same time
  // read the same QUEUED rows and both sent them. Every row is now CLAIMED (status SENDING, one atomic update) right
  // before its send; a run that cannot claim it skips it. A claim left by a crashed run goes back to QUEUED after 15 min.
  {
    const stuck = await prisma.waOutbox.findMany({ where: { status: 'SENDING' }, select: { id: true, error: true } }).catch(() => []);
    const old = stuck.filter((r) => { const t = Date.parse(String(r.error ?? '').replace(/^sending since /, '')); return !Number.isFinite(t) || Date.now() - t > 15 * 60_000; }).map((r) => r.id);
    if (old.length) await prisma.waOutbox.updateMany({ where: { id: { in: old }, status: 'SENDING' }, data: { status: 'QUEUED', error: 'claim expired – queued again' } });
  }
  // Puja 22-12-2026 ("factory group mein entry aur part drawing approval messages stop karo abhi ke liye"): kinds in
  // exec_settings WA_PAUSED_KINDS (regex parts, comma list) are not sent and get no reminders – status PAUSED.
  {
    const exP = (await import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}))) as Record<string, string>;
    const parts = String(exP.WA_PAUSED_KINDS ?? '').split(/[\s,;]+/).filter(Boolean);
    if (parts.length) {
      const re = new RegExp(parts.map((x) => x.replace(/[^A-Z0-9_]/gi, '')).filter(Boolean).join('|'), 'i');
      const cand = await prisma.waOutbox.findMany({ where: { status: { in: ['QUEUED', 'QUEUED_URGENT', 'HELD_HOURS', 'SENT'] } }, select: { id: true, kind: true, status: true } });
      const ids = cand.filter((r) => re.test(r.kind)).map((r) => r.id);
      if (ids.length) await prisma.waOutbox.updateMany({ where: { id: { in: ids } }, data: { status: 'PAUSED', error: 'paused – exec_settings WA_PAUSED_KINDS (Puja 22-12-2026)' } });
    }
  }
  const rows = await prisma.waOutbox.findMany({ where: { status: { in: ['QUEUED', 'QUEUED_URGENT', 'HELD_HOURS'] }, kind: { not: 'SCRAP_VOICE' } }, orderBy: { id: 'asc' }, take: limit });
  if (!rows.length) return [];
  const claim = async (id: number) => (await prisma.waOutbox.updateMany({ where: { id, status: { in: ['QUEUED', 'QUEUED_URGENT', 'HELD_HOURS'] } }, data: { status: 'SENDING', error: `sending since ${new Date().toISOString()}` } })).count === 1;
  // 24-12-2026: the result of a send is written with one more try (a dropped DB connection failed the first write) –
  // a message that went out but stayed SENDING was sent a second time when its claim expired.
  const saveResult = (id: number, data: Prisma.WaOutboxUpdateInput) => prisma.waOutbox.update({ where: { id }, data }).catch(() => prisma.waOutbox.update({ where: { id }, data }));
  const [exec, satya] = await Promise.all([
    import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}) as Record<string, string>),
    import('@/modules/satya/server/settings').then((m) => m.getSatyaSettings()).catch(() => null),
  ]);
  const ex = exec as Record<string, string>;
  const fromNumbers = [ex.CUTTING_REVIEW_WA_FROM, process.env.WA_FROM_NUMBER].filter((x): x is string => !!x);
  const bossNumbers = [satya?.pujaMobile ?? undefined, ex.WA_BOSS_NUMBERS].filter((x): x is string => !!x).flatMap((x) => x.split(/[\s,;]+/));
  const numbers = [...new Set(rows.map((r) => r.toNumber ?? '').filter(Boolean))];
  const since = new Date(Date.now() - 7 * 86400_000);
  // Each person's open items (queued / held / sent and not marked done in the last 7 days) – listed under every message.
  const open = await prisma.waOutbox.findMany({ where: { status: { in: ['QUEUED', 'QUEUED_URGENT', 'HELD_HOURS', 'SENT'] }, toNumber: { in: numbers }, createdAt: { gte: since }, kind: { not: 'SCRAP_VOICE' } }, select: { id: true, kind: true, toNumber: true, body: true, refTable: true, refId: true }, orderBy: { id: 'asc' } });
  const apprIds = open.filter((r) => r.refTable === 'approval_requests' && r.refId).map((r) => r.refId!) as number[];
  const decided = new Set(apprIds.length ? (await prisma.approvalRequest.findMany({ where: { id: { in: apprIds }, status: { not: 'PENDING' } }, select: { id: true } }).catch(() => [])).map((x) => x.id) : []);
  // Puja 25-12-2026 (#36 to Minmoy listed 12 AI alerts as "Pending with you"): information kinds are nobody's pending work.
  const { noRemindKinds: infoOf } = await import('@/lib/wa/outboxRules');
  const infoKinds = new Set(infoOf(textSetting(ex, 'WA_NO_REMIND_KINDS')).filter((k) => !/^(PENDING_INPUT|VENDOR_NOTICE|APPROVAL_LINK|APPROVAL_ESCALATION)$/.test(k)));
  const pendingOf = new Map<string, { id: number; body: string }[]>();
  for (const r of open) {
    if (infoKinds.has(r.kind)) continue;
    if (r.refTable === 'approval_requests' && r.refId && decided.has(r.refId)) continue;
    const k = digits(r.toNumber);
    pendingOf.set(k, [...(pendingOf.get(k) ?? []), { id: r.id, body: r.body.replace(/^Satya,\s*app mein/i, 'App mein') }]);
  }
  // Puja 24 / 25-12-2026: the record behind each message is read again right before it goes (approval decided, task closed,
  // allocation withdrawn, order cancelled …) and the same text never goes twice – such a row is closed with the reason.
  const { outboxStop } = await import('@/lib/wa/preSend');
  const { waEvent: stopEvent } = await import('@/lib/wa/events');
  const stopped = async (r: (typeof rows)[number]) => {
    const s = await outboxStop(r);
    if (!s && r.kind === 'FACTORY_CUT_REGISTER') {
      // The register of today, not the figures and file of the day it was first queued.
      const fresh = await import('@/modules/factory/server/cutRegister').then((m) => m.refreshCutRegisterMessage(r.id, r.refId)).catch((e: Error) => { console.error('[cut register refresh]', e.message); return undefined; });
      if (fresh === undefined) return true; // could not be built now – next run
      if (fresh) { Object.assign(r, fresh); return false; }
      await prisma.waOutbox.update({ where: { id: r.id }, data: { status: 'DONE', error: 'Not sent – no line left to check' } });
      await stopEvent([r.id], 'CLOSED', { detail: 'no line left to check' });
      return true;
    }
    if (!s) return false;
    if (s.wait) return true; // stays queued for the next run
    await prisma.waOutbox.update({ where: { id: r.id }, data: { status: s.duplicate ? 'CANCELLED' : 'DONE', error: s.why.slice(0, 500) } });
    await stopEvent([r.id], s.duplicate ? 'CANCELLED' : 'CLOSED', { detail: s.why });
    return true;
  };
  // Group messages without a person (e.g. DI -> Accounts group before the accountant's mobile is set): straight to the
  // group within staff hours, attachment as a document.
  const groupOnly = rows.filter((r) => r.groupName && !digits(r.toNumber));
  if (groupOnly.length) {
    const { inStaffHours, groupItemText } = await import('@/lib/wa/outboxRules');
    const { sendWhatsAppMention: sendG, sendWhatsAppDocument: sendD } = await import('@/lib/whatsapp');
    const okNow = inStaffHours(new Date(), ex.CUTTING_REVIEW_HOLIDAYS ?? '');
    for (const r of groupOnly) {
      if (!okNow) {
        await prisma.waOutbox.update({ where: { id: r.id }, data: { status: 'HELD_HOURS', error: 'Pending – office hours (Mon–Sat 9 am – 7 pm, not holidays)' } });
        continue;
      }
      const gid = await import('@/modules/factory/server/stagePlanWa').then((m) => m.groupJid(r.groupName!)).catch(() => null);
      if (!gid) {
        await prisma.waOutbox.update({ where: { id: r.id }, data: { status: 'FAILED', error: `group ${r.groupName} not found` } });
        continue;
      }
      if (await stopped(r)) continue;
      if (!(await claim(r.id))) continue;
      const att = r.attachmentKey ? await import('@/lib/s3').then((m) => m.getObject(r.attachmentKey!)).catch(() => null) : null;
      // Cut pieces register (Puja 20-12-2026): Souren and Pandeyji tagged – mobiles from WA_ROUTE_CUT_REGISTER, else found in the group by name.
      let tags: string[] = [];
      let tagLine = '';
      if (r.kind === 'FACTORY_CUT_REGISTER' || r.kind === 'FACTORY_STORE_LOCATION') {
        const { parseRoute } = await import('@/lib/wa/outboxRules');
        const route = parseRoute(ex.WA_ROUTE_CUT_REGISTER ?? 'Souren: | Pandeyji:');
        const byMob = route.filter((p) => p.mobile.length >= 10).map((p) => ({ name: p.name, mobile: p.mobile.length === 10 ? `91${p.mobile}` : p.mobile }));
        const missing = route.filter((p) => p.mobile.length < 10).map((p) => p.name);
        const found = missing.length ? await import('@/modules/factory/server/cutRegister').then((m) => m.mentionsByName(gid, missing)).catch(() => []) : [];
        const all = [...byMob, ...found];
        tags = all.map((p) => p.mobile);
        tagLine = all.length ? `${all.map((p) => `@${p.mobile} (${p.name})`).join(' ')}\n` : '';
      }
      const text = groupItemText(r, tagLine, !!r.sentAt);
      const res = att ? await sendD(gid, { base64: Buffer.from(att.body).toString('base64'), fileName: r.attachmentName ?? 'document.pdf', mimetype: att.contentType || 'application/pdf' }, text, tags, key) : await sendG(gid, text, tags, key);
      await saveResult(r.id, res.ok ? { status: 'SENT', sentAt: new Date(), providerId: res.id ?? null, error: `in group ${r.groupName}` } : { status: 'FAILED', error: res.error ?? 'not sent' });
    }
  }
  const viaPlan = rows.filter((r) => !(r.groupName && !digits(r.toNumber)));
  if (!viaPlan.length) return [];
  const plan = planFlush(
    viaPlan.map((r) => ({ id: r.id, kind: r.kind, toNumber: r.toNumber, toName: r.toName, body: r.body, urgent: r.status === 'QUEUED_URGENT' })),
    new Map(),
    { now: new Date(), holidays: ex.CUTTING_REVIEW_HOLIDAYS ?? '', fromNumbers, bossNumbers, anyTime: String(ex.WA_STAFF_HOURS_ONLY ?? 'true') === 'false' },
  );
  const { itemText, groupFor, parseRoute } = await import('@/lib/wa/outboxRules');
  const { waEvent } = await import('@/lib/wa/events');
  // Puja 20-12-2026: who does the work, via whom – tagged together in the group.
  const routeOf = (kind: string) => parseRoute(kind === 'STOCK_CHECK' ? ex.WA_ROUTE_STOCK_CHECK : kind === 'PART_DRAWING_VALIDATION' || kind === 'FACTORY_APPROVAL' ? ex.WA_ROUTE_PART_DRAWING : '');
  const sentBeforeIds = new Set(rows.filter((r) => r.sentAt).map((r) => r.id));
  const { sendWhatsAppMention, sendWhatsAppDocument } = await import('@/lib/whatsapp');
  const extra = new Map(rows.map((r) => [r.id, r]));
  const groups = { factory: ex.WA_GROUP_FACTORY ?? 'CEEBUILD FACTORY', office: ex.WA_GROUP_OFFICE ?? 'CEEBUILD ORDERS' };
  const personalKinds = String(ex.WA_PERSONAL_KINDS ?? 'VENDOR_NOTICE,SYNC_FAILED,AI_GUARD,SCHEDULED_JOB').split(/[\s,;]+/).filter(Boolean);
  const boss = new Set(bossNumbers.map(digits));
  const jidCache = new Map<string, string | null>();
  const jid = async (name: string) => {
    if (!jidCache.has(name)) jidCache.set(name, await import('@/modules/factory/server/stagePlanWa').then((m) => m.groupJid(name)).catch(() => null));
    return jidCache.get(name) ?? null;
  };
  const out: { id: number; ok: boolean; error?: string }[] = [];
  for (const d of plan) {
    if ('hold' in d) {
      const fresh = rows.filter((x) => d.hold.some((h) => h.id === x.id) && x.status !== 'HELD_HOURS').map((x) => x.id);
      await prisma.waOutbox.updateMany({ where: { id: { in: d.hold.map((r) => r.id) }, status: { not: 'QUEUED_URGENT' } }, data: { status: 'HELD_HOURS', error: d.why } });
      await waEvent(fresh, 'HELD', { detail: d.why });
      continue;
    }
    if ('block' in d) {
      await prisma.waOutbox.updateMany({ where: { id: { in: d.block.map((r) => r.id) } }, data: { status: 'BLOCKED', error: d.why } });
      await waEvent(d.block.map((r) => r.id), 'BLOCKED', { detail: d.why, sentTo: d.to });
      d.block.forEach((r) => out.push({ id: r.id, ok: false, error: d.why }));
      continue;
    }
    // Puja 20-12-2026: a separate, numbered message for every item – in the person's group with the person tagged
    // (Puja and personal kinds: to the person's own number), with the person's pending items under it.
    for (const r of d.send) {
      const route = routeOf(r.kind);
      const x = extra.get(r.id);
      const gName = x?.groupName || (boss.has(d.to) && !route.length ? null : groupFor(r.kind, groups, personalKinds));
      const gid = gName ? await jid(gName) : null;
      const text = itemText(r, pendingOf.get(d.to) ?? [], !!gid, { route, reminder: sentBeforeIds.has(r.id), info: infoKinds.has(r.kind) });
      const routeTags = route.map((p) => p.mobile).filter((m) => m.length >= 10);
      // A routed item (doer via coordinator) never falls back to the row's own number – that number may be an old
      // owner's (Satya) or wrong; without route numbers it goes to the group with the names only, untagged.
      const tags = route.length ? routeTags : [d.to];
      if (route.length && !tags.length && !gid) {
        await prisma.waOutbox.update({ where: { id: r.id }, data: { status: 'NO_NUMBER', error: 'No mobile on the route (exec_settings WA_ROUTE_*) and no group – not sent' } });
        await waEvent([r.id], 'HELD', { detail: 'route has no mobile, no group' });
        continue;
      }
      if (x && (await stopped(x))) continue;
      if (!(await claim(r.id))) continue;
      try {
        // Attachment (DI draft tax invoice): sent as a document with the text as caption.
        const att = x?.attachmentKey ? await import('@/lib/s3').then((m) => m.getObject(x.attachmentKey!)).catch(() => null) : null;
        if (x?.attachmentKey && !att) throw new Error(`attachment ${x.attachmentName ?? x.attachmentKey} not found in the file store`);
        const res = att
          ? await sendWhatsAppDocument(gid ?? tags[0], { base64: Buffer.from(att.body).toString('base64'), fileName: x!.attachmentName ?? 'document.pdf', mimetype: att.contentType || 'application/pdf' }, text, gid ? tags : [], key)
          : gid ? await sendWhatsAppMention(gid, text, tags, key) : (await sendWhatsApp(tags.length ? tags : [d.to], text, key))[0];
        await saveResult(r.id, res?.ok ? { status: 'SENT', sentAt: new Date(), providerId: res.id ?? null, error: gid ? `in group ${gName}` : gName ? `group ${gName} not found – sent personally` : null } : { status: 'FAILED', error: res?.error ?? 'not sent' });
        if (res?.ok) await (await import('./waLog')).recordOwnSend({ messageId: res.id, chatJid: gid ?? `${(tags[0] ?? d.to).replace(/^(\d{10})$/, '91$1')}@s.whatsapp.net`, chatName: gName, body: text, outboxId: r.id });
        await waEvent([r.id], res?.ok ? (sentBeforeIds.has(r.id) ? 'REMINDER' : 'SENT') : 'FAILED', { detail: res?.ok ? text : (res?.error ?? 'not sent'), sentTo: gid ? `${gName} (${tags.join(', ')})` : tags.join(', '), providerId: res?.id ?? null });
        out.push({ id: r.id, ok: !!res?.ok, error: res?.error });
      } catch (e) {
        await prisma.waOutbox.update({ where: { id: r.id }, data: { status: 'FAILED', error: (e as Error).message.slice(0, 500) } });
        await waEvent([r.id], 'FAILED', { detail: (e as Error).message });
        out.push({ id: r.id, ok: false, error: (e as Error).message });
      }
    }
  }
  return out;
}

/**
 * Puja 20-12-2026 ("any time until it is closed / reply received"): an item is closed when its approval is decided, its
 * task is closed, it is marked Done or a reply comes (REPLIED, /api/n8n/wa-reply). An item sent and still open after
 * exec_settings WA_REMIND_HOURS (24; 0 = off) is queued again and goes as "Reminder – still open: #id".
 */
async function closeAndRemind() {
  const open = await prisma.waOutbox.findMany({ where: { status: { in: ['SENT', 'QUEUED', 'QUEUED_URGENT', 'HELD_HOURS'] }, refTable: { in: ['approval_requests', 'admin_tasks'] }, refId: { not: null } }, select: { id: true, refTable: true, refId: true } });
  const ids = (t: string) => open.filter((r) => r.refTable === t).map((r) => r.refId!) as number[];
  const [appr, tasks] = await Promise.all([
    ids('approval_requests').length ? prisma.approvalRequest.findMany({ where: { id: { in: ids('approval_requests') }, status: { not: 'PENDING' } }, select: { id: true } }) : [],
    ids('admin_tasks').length ? prisma.adminTask.findMany({ where: { id: { in: ids('admin_tasks') }, status: { not: 'OPEN' } }, select: { id: true } }) : [],
  ]);
  const closedAppr = new Set(appr.map((x) => x.id));
  const closedTask = new Set(tasks.map((x) => x.id));
  // A "Validate part drawings" item whose order has no part drawing left to validate is closed too.
  const openTaskIds = ids('admin_tasks').filter((x) => !closedTask.has(x));
  if (openTaskIds.length) {
    const pt = await prisma.adminTask.findMany({ where: { id: { in: openTaskIds }, title: { startsWith: 'Validate part drawings' }, refTable: 'orders', refId: { not: null } }, select: { id: true, refId: true } });
    const pend = await partDrawingsPending(pt.map((t) => t.refId!));
    pt.filter((t) => !(pend.get(t.refId!) ?? 0)).forEach((t) => closedTask.add(t.id));
  }
  const done = open.filter((r) => (r.refTable === 'approval_requests' ? closedAppr : closedTask).has(r.refId!)).map((r) => r.id);
  // Part drawing WhatsApp switched off (Puja validates herself): open items close, no reminders.
  const exp = (await import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}))) as Record<string, string>;
  if (String(exp.WA_PART_DRAWING_ON ?? 'false') !== 'true') {
    const pd = await prisma.waOutbox.findMany({ where: { kind: 'PART_DRAWING_VALIDATION', status: { in: ['SENT', 'QUEUED', 'QUEUED_URGENT', 'HELD_HOURS', 'NO_NUMBER'] } }, select: { id: true } });
    done.push(...pd.map((x) => x.id).filter((x) => !done.includes(x)));
  }
  if (done.length) {
    await prisma.waOutbox.updateMany({ where: { id: { in: done } }, data: { status: 'DONE', error: 'Closed – approval decided / task closed / drawings validated' } });
    await (await import('@/lib/wa/events')).waEvent(done, 'CLOSED', { detail: 'approval decided / task closed' });
  }
  const ex = (await import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}))) as Record<string, string>;
  const hours = Number(ex.WA_REMIND_HOURS ?? 24);
  // 24-12-2026 ("kuch messages double ja rahe hain"): every SENT kind but four was re-queued here daily, for ever – on top
  // of the kind's own reminder (pending inputs, vendor notices) and for information nothing closes (n8n digest).
  const { noRemindKinds } = await import('@/lib/wa/outboxRules');
  if (hours > 0) await prisma.waOutbox.updateMany({ where: { status: 'SENT', sentAt: { lt: new Date(Date.now() - hours * 3600_000) }, kind: { notIn: noRemindKinds(textSetting(ex, 'WA_NO_REMIND_KINDS')) } }, data: { status: 'QUEUED', error: 'reminder – still open' } });
}

/** Part drawings still waiting for validation per order (drawing_validations PART: pending / change asked / clarification). */
export async function partDrawingsPending(orderIds: number[]): Promise<Map<number, number>> {
  if (!orderIds.length) return new Map();
  // 24-12-2026: only the newest row of each mark's CURRENT drawing – rows of superseded revisions / deleted rows were
  // counted, so validated drawings still went as "N part drawing(s) still to validate".
  const { currentPartDrawings } = await import('@/modules/drawingValidation/server/service');
  const { pendingOnCurrent } = await import('@/lib/drawingValidation/gate');
  const { norm } = await import('@/lib/drawingmap/mapping');
  const [cur, vals] = await Promise.all([
    currentPartDrawings(orderIds, prisma, { light: true }),
    prisma.drawingValidation.findMany({ where: { orderId: { in: orderIds }, unitKind: 'PART', deletedAt: null }, orderBy: { id: 'desc' }, select: { orderId: true, markNo: true, drawingRef: true, status: true } }),
  ]);
  return pendingOnCurrent(vals.map((v) => ({ orderId: v.orderId, mark: norm(v.markNo), drawingRef: v.drawingRef, status: v.status })), new Map([...cur].map(([k, d]) => [k, d.ref])));
}

/**
 * One WhatsApp per open "Validate part drawings" task (Puja 20-12-2026: Souren via Tanmoy); closes with the task.
 * Puja 20-12-2026 ("validated drawing ke liye bhi msg kr dia?"): only while the order still has part drawings waiting –
 * the message says the live count; a task whose drawings are all validated gets no message.
 */
export async function queuePartDrawingTasks() {
  const exs = (await import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}))) as Record<string, string>;
  // Puja 21-12-2026: "validation to main kar rahi hun" – no part drawing WhatsApp unless switched on.
  if (String(exs.WA_PART_DRAWING_ON ?? 'false') !== 'true') return 0;
  const all = await prisma.adminTask.findMany({ where: { status: 'OPEN', title: { startsWith: 'Validate part drawings' } }, select: { id: true, title: true, details: true, refTable: true, refId: true } });
  const pend = await partDrawingsPending(all.filter((t) => t.refTable === 'orders' && t.refId).map((t) => t.refId!));
  const tasks = all
    .filter((t) => t.refTable !== 'orders' || !t.refId || (pend.get(t.refId) ?? 0) > 0)
    .map((t) => ({ ...t, title: t.refTable === 'orders' && t.refId ? `${t.title.split(':')[0]}: ${pend.get(t.refId)} part drawing(s) still to validate` : t.title }));
  if (!tasks.length) return 0;
  const have = new Set((await prisma.waOutbox.findMany({ where: { refTable: 'admin_tasks', refId: { in: tasks.map((t) => t.id) } }, select: { refId: true } })).map((r) => r.refId));
  const ex = (await import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}))) as Record<string, string>;
  const { parseRoute } = await import('@/lib/wa/outboxRules');
  const route = parseRoute(ex.WA_ROUTE_PART_DRAWING);
  const to = route.find((p) => p.mobile.length >= 10)?.mobile ?? null;
  let n = 0;
  for (const t of tasks) {
    if (have.has(t.id)) continue;
    const { waQueue } = await import('@/lib/wa/outbox');
    const base = (process.env.APP_BASE_URL || '').replace(/\/+$/, '');
    const body = `${t.title}${base ? `\nOpen: ${base}/factory/section-release?step=validate` : ''}`;
    if (to) await waQueue([to], body, { kind: 'PART_DRAWING_VALIDATION', toName: route.map((p) => p.name).join(' via '), refTable: 'admin_tasks', refId: t.id, by: 'system' });
    else await prisma.waOutbox.create({ data: { kind: 'PART_DRAWING_VALIDATION', toNumber: null, toName: 'Souren via Tanmoy', body, refTable: 'admin_tasks', refId: t.id, status: 'NO_NUMBER', error: 'exec_settings WA_ROUTE_PART_DRAWING has no mobile', createdByName: 'system' } });
    n++;
  }
  return n;
}

/** A WhatsApp reply closes the item (Puja 20-12-2026): quoted message id, else "#id" in the text from the same number. */
export async function recordWaReply(from: string, text: string, quotedId: string | null) {
  const { replyTargets, digits } = await import('@/lib/wa/outboxRules');
  const ids = new Set<number>();
  if (quotedId) (await prisma.waOutbox.findMany({ where: { providerId: quotedId }, select: { id: true } })).forEach((r) => ids.add(r.id));
  const named = replyTargets(text);
  if (named.length) {
    const rows = await prisma.waOutbox.findMany({ where: { id: { in: named } }, select: { id: true, toNumber: true, toName: true, body: true } });
    const f = digits(from);
    // Any of the tagged people may answer (doer or via) – a number on the route or the row's own number.
    rows.filter((r) => digits(r.toNumber) === f || /via/.test(r.toName ?? '')).forEach((r) => ids.add(r.id));
  }
  if (!ids.size) return { closed: 0 };
  const res = await prisma.waOutbox.updateMany({ where: { id: { in: [...ids] }, status: { notIn: ['DONE', 'CANCELLED'] } }, data: { status: 'REPLIED', error: `Reply from ${from}: ${text}`.slice(0, 500) } });
  await (await import('@/lib/wa/events')).waEvent([...ids], 'REPLIED', { detail: text, sentTo: from, by: from });
  // Rule 295: a reply to an offcut cut message lets the next one go.
  await import('@/modules/satya/server/offcutCutWa').then((m) => m.releaseOffcutQueue()).catch(() => 0);
  return { closed: res.count };
}

export async function listOutbox(kind?: string, statuses?: string[], q?: string) {
  const t = (q ?? '').trim();
  const or = t
    ? [{ toName: { contains: t, mode: 'insensitive' as const } }, { toNumber: { contains: t.replace(/\D/g, '') || t } }, { body: { contains: t, mode: 'insensitive' as const } }, { kind: { contains: t, mode: 'insensitive' as const } }, ...(/^#?\d+$/.test(t) ? [{ id: Number(t.replace('#', '')) }] : [])]
    : undefined;
  return prisma.waOutbox.findMany({ where: { ...(kind ? { kind } : {}), ...(statuses?.length ? { status: { in: statuses } } : {}), ...(or ? { OR: or } : {}) }, orderBy: { id: 'desc' }, take: 300 });
}

/** Every copy the app sent of one item (row provider id + follow-up record) deleted for everyone. */
async function deleteSentCopies(row: { id: number; providerId: string | null; toNumber: string | null; error: string | null }): Promise<string> {
  const { Prisma } = await import('@prisma/client');
  const ev = await prisma.$queryRaw<{ provider_id: string | null; sent_to: string | null }[]>(Prisma.sql`SELECT provider_id, sent_to FROM wa_outbox_events WHERE outbox_id = ${row.id} AND provider_id IS NOT NULL`).catch(() => []);
  const ids = [...new Set([row.providerId, ...ev.map((e) => e.provider_id)].filter((x): x is string => !!x))];
  if (!ids.length) return 'nothing to delete';
  const groupName = (row.error ?? '').match(/in group (.+)$/)?.[1] ?? ev.map((e) => e.sent_to?.match(/^(.+?) \(/)?.[1]).find(Boolean) ?? null;
  const jid = groupName ? await import('@/modules/factory/server/stagePlanWa').then((m) => m.groupJid(groupName)).catch(() => null) : row.toNumber ? `${row.toNumber.replace(/\D/g, '').replace(/^(\d{10})$/, '91$1')}@s.whatsapp.net` : null;
  if (!jid) return 'chat not found – delete by hand';
  const { deleteWhatsAppForEveryone } = await import('@/lib/whatsapp');
  let ok = 0;
  const errs: string[] = [];
  for (const mid of ids) {
    const r = await deleteWhatsAppForEveryone(jid, mid);
    if (r.ok) ok++;
    else errs.push(r.error ?? 'failed');
  }
  await (await import('@/lib/wa/events')).waEvent([row.id], 'DELETED', { detail: `${ok} of ${ids.length} deleted for everyone${errs.length ? ` – ${errs[0]}` : ''}`, sentTo: jid });
  return `${ok} of ${ids.length} old cop${ids.length === 1 ? 'y' : 'ies'} deleted`;
}

/** Admin › WhatsApp (Puja 20-12-2026): mark an outbox row done / release a held one / cancel – logged in edit_logs. */
export async function outboxAction(id: number, action: 'DONE' | 'RELEASE' | 'CANCEL' | 'RETRY' | 'RESEND' | 'UNSEND' | 'NOTE_DONE', byName: string) {
  const row = await prisma.waOutbox.findUnique({ where: { id } });
  if (!row) throw new Error('Message not found.');
  if (action === 'NOTE_DONE') {
    // Puja 21-12-2026: a reply in the same chat, quoting the message, "Validated – not pending", Puja tagged; item closed.
    if (!row.providerId) throw new Error('This message has no WhatsApp id – it cannot be quoted.');
    const ex = (await import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}))) as Record<string, string>;
    const satya = await import('@/modules/satya/server/settings').then((m) => m.getSatyaSettings()).catch(() => null);
    const puja = String(ex.WA_DONE_NOTE_TAG || satya?.pujaMobile || '8820044755').replace(/\D/g, '').slice(-10);
    const groupName = (row.error ?? '').match(/in group (.+)$/)?.[1] ?? null;
    const jid = groupName ? await import('@/modules/factory/server/stagePlanWa').then((m) => m.groupJid(groupName)).catch(() => null) : row.toNumber ? `${row.toNumber.replace(/\D/g, '').replace(/^(\d{10})$/, '91$1')}@s.whatsapp.net` : null;
    if (!jid) throw new Error('Chat not found for this message.');
    const text = `#${id} – Validated, not pending. @91${puja}`;
    const r = await (await import('@/lib/whatsapp')).sendWhatsAppReply(jid, text, row.providerId, [puja]);
    if (!r.ok) throw new Error(`Not sent: ${r.error}`);
    await prisma.waOutbox.update({ where: { id }, data: { status: 'DONE', error: 'Validated – not pending (reply sent)' } });
    await prisma.editLog.create({ data: { tableName: 'wa_outbox', recordId: id, fieldName: 'status', oldValue: row.status, newValue: 'DONE (validated – reply sent)', userName: byName } });
    await (await import('@/lib/wa/events')).waEvent([id], 'DONE', { detail: text, sentTo: groupName ?? jid, providerId: r.id ?? null, by: byName });
    return `Message #${id}: reply "Validated, not pending" sent.`;
  }
  if (action === 'UNSEND') {
    // Sent by mistake (e.g. for drawings already validated): deleted for everyone in WhatsApp, item closed.
    const deleted = await deleteSentCopies(row);
    await prisma.waOutbox.update({ where: { id }, data: { status: 'CANCELLED', error: `deleted from WhatsApp (${deleted})` } });
    await prisma.editLog.create({ data: { tableName: 'wa_outbox', recordId: id, fieldName: 'status', oldValue: row.status, newValue: 'CANCELLED (deleted from WhatsApp)', userName: byName } });
    return `Message #${id}: ${deleted}.`;
  }
  if (action === 'RESEND') {
    // Puja 20-12-2026: a message sent with a wrong tag / old owner's name is sent again corrected (the old one is
    // deleted in WhatsApp by hand); "Satya, " at the start of an old text is dropped.
    if (!['SENT', 'DONE', 'REPLIED'].includes(row.status)) throw new Error('Only a sent message can be sent again corrected.');
    const body = row.body.replace(/^Satya,\s*app mein/i, 'App mein');
    // The wrong message(s) are deleted for everyone first (the app is the sender – WhatsApp allows ~2 days).
    const deleted = await deleteSentCopies(row);
    await prisma.waOutbox.update({ where: { id }, data: { status: 'QUEUED', body, sentAt: null, error: `resend corrected (${deleted})` } });
    await prisma.editLog.create({ data: { tableName: 'wa_outbox', recordId: id, fieldName: 'status', oldValue: row.status, newValue: 'QUEUED (resend corrected)', userName: byName } });
    await (await import('@/lib/wa/events')).waEvent([id], 'RESEND', { detail: 'sent again corrected', by: byName });
    return `Message #${id} will be sent again corrected.`;
  }
  const next = action === 'DONE' ? 'DONE' : action === 'CANCEL' ? 'CANCELLED' : 'QUEUED';
  if (action === 'DONE' && row.status !== 'SENT') throw new Error('Only a sent message can be marked done.');
  if ((action === 'RELEASE' || action === 'RETRY') && !['HELD_AUTO_SEND_OFF', 'HELD_HOURS', 'FAILED', 'BLOCKED'].includes(row.status)) throw new Error('Only held / failed messages can be sent again.');
  await prisma.waOutbox.update({ where: { id }, data: { status: next, error: action === 'DONE' ? row.error : null } });
  await prisma.editLog.create({ data: { tableName: 'wa_outbox', recordId: id, fieldName: 'status', oldValue: row.status, newValue: next, userName: byName } });
  await (await import('@/lib/wa/events')).waEvent([id], action === 'DONE' ? 'DONE' : action === 'CANCEL' ? 'CANCELLED' : 'RELEASED', { by: byName });
  return `Message #${id}: ${row.status} → ${next}.`;
}

export async function outboxSummary() {
  const g = await prisma.waOutbox.groupBy({ by: ['status'], _count: { _all: true } });
  return Object.fromEntries(g.map((x) => [x.status, x._count._all])) as Record<string, number>;
}
