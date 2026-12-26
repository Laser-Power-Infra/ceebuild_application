import 'server-only';
import { randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { callN8n, n8nConfigured } from '@/lib/n8n';
import { pickRate } from '@/lib/costing/calc';
import { allRates } from '@/modules/costing/server/master';
import { putObject, s3Configured } from '@/lib/s3';
import { sendWaTemplate, waBusinessConfigured } from '@/lib/whatsappBusiness';
import { evolutionConfigured } from '@/lib/whatsapp';
import { waQueue } from '@/lib/wa/outbox';
import { reminderDue, runReceiptChecks, worstDecision, type CheckItem, type LotIn, type PoLineIn } from '@/lib/vendor/checks';
import { leaksIn, renderDebitNoteEmail, renderFlagEmail, renderNoticeEmail, renderWhatsApp, type NoticeFacts } from '@/lib/vendor/messages';
import { renderDebitNotePdf } from '@/lib/vendor/debitNotePdf';
import { sameSupplier } from '@/lib/planning/indentView';
import { getNotifySettings, type NotifySettings } from './master';
import { OUTCOMES, VENDOR_RESPONSES } from '../types';

type Db = typeof prisma | Prisma.TransactionClient;
const num = (v: Prisma.Decimal | null | undefined) => (v === null || v === undefined ? null : v.toNumber());
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const r2 = (n: number) => Math.round(n * 100) / 100;
const list = (s: string | null | undefined) => String(s ?? '').split(/[;,\s]+/).filter((x) => /@/.test(x));

/** Our company on vendor documents (the sender, not a client). */
export const COMPANY = 'Ceebuild Company Private Limited';

// ---------------------------------------------------------------- safety switch

/**
 * Vendor messages leave the building only when ALL hold: not a test run, env VENDOR_NOTIFY=on and
 * the "enabled" switch in vendor_notify_settings. Default OFF on every machine (nothing in .env).
 * Otherwise every message is still rendered and logged as BLOCKED with the reason.
 */
export function notifyBlockedReason(s: Pick<NotifySettings, 'enabled'>): string | null {
  if (process.env.NODE_TEST_CONTEXT) return 'test run – vendor messages blocked';
  if (String(process.env.VENDOR_NOTIFY ?? '').toLowerCase() !== 'on') return 'VENDOR_NOTIFY is off on this server – not sent';
  if (!s.enabled) return 'vendor notifications disabled in settings – not sent';
  return null;
}

export const ackUrlOf = (s: Pick<NotifySettings, 'publicBaseUrl'>, token: string) =>
  `${(s.publicBaseUrl || process.env.NEXTAUTH_URL || '').replace(/\/+$/, '')}/vendor-ack/${token}`;

// ---------------------------------------------------------------- evaluation

interface Ctx {
  settings: NotifySettings;
  vendor: { id: number; name: string; address: string | null; gstNo: string | null; emailQuality: string | null; emailPo: string | null; whatsapp: string | null; mobile: string | null; tolPlusMaxMm: number | null } | null;
  lines: (PoLineIn & { orderRef: string | null; orderDate: string | null; indentNo: string })[];
  scrapRate: number | null;
  stdKgPerM: Record<string, number>;
  /** Our client / project / order names: must never reach the vendor. */
  forbidden: string[];
  orderRef: string;
}

/** PO lines the receipt is compared with: the chosen indent, else the lines ordered to this vendor, else the current primary indent. Stock lines are not PO lines. */
async function poLines(db: Db, orderId: number, indentId: number | null, vendor: { id: number; name: string } | null, beforeReceiptId: number | null): Promise<Ctx['lines']> {
  const indents = await db.rmIndent.findMany({ where: { orderId, status: { not: 'CANCELLED' } }, orderBy: { id: 'desc' }, include: { lines: { orderBy: { id: 'asc' } } } });
  let picked = indentId ? indents.filter((i) => i.id === indentId) : [];
  let lines = picked.flatMap((i) => i.lines.map((l) => ({ l, i })));
  if (!indentId && vendor) lines = indents.flatMap((i) => i.lines.filter((l) => l.vendorId === vendor.id || sameSupplier(l.orderedToName, vendor.name)).map((l) => ({ l, i })));
  if (!lines.length && !indentId) {
    picked = [indents.find((i) => i.kind === 'PRIMARY' && i.status === 'ISSUED') ?? indents.find((i) => i.kind === 'PRIMARY')].filter((x): x is (typeof indents)[number] => !!x);
    lines = picked.flatMap((i) => i.lines.map((l) => ({ l, i })));
  }
  lines = lines.filter(({ l }) => l.orderedToKind !== 'STOCK');
  // Received before this receipt on each line (explicit link, else section + ordered length on the same indent).
  const earlier = await db.rmReceiptLot.findMany({
    where: { receipt: { orderId, ...(beforeReceiptId ? { id: { lt: beforeReceiptId } } : {}) }, decision: { not: 'REJECTED' } },
    select: { indentLineId: true, sectionKey: true, orderedLengthMm: true, nos: true, wtKg: true, measuredLengthMm: true, receipt: { select: { indentId: true } } },
  });
  return lines.map(({ l, i }) => {
    const mine = earlier.filter((e) => (e.indentLineId ? e.indentLineId === l.id : e.receipt.indentId === i.id && e.sectionKey === l.sectionKey && e.orderedLengthMm === l.barLengthMm));
    const kgm = num(l.kgPerM);
    return {
      id: l.id,
      sectionKey: l.sectionKey,
      sectionLabel: l.sectionLabel ?? l.sectionKey,
      lengthMm: l.barLengthMm,
      orderedNos: l.orderedBars ?? l.bars + l.bufferBars,
      kgPerM: kgm,
      ratePerKg: num(l.orderRate),
      deliveryDate: ymd(l.deliveryDate),
      receivedBeforeNos: mine.reduce((a, e) => a + e.nos, 0),
      receivedBeforeKg: mine.reduce((a, e) => a + (num(e.wtKg) ?? (kgm ? (e.measuredLengthMm / 1000) * e.nos * kgm : 0)), 0),
      orderRef: l.orderRef,
      orderDate: ymd(l.orderDate),
      indentNo: i.indentNo,
    };
  });
}

async function context(db: Db, o: { orderId: number; indentId: number | null; vendorId: number | null; receiptId: number | null; date: string }): Promise<Ctx> {
  const [settings, order, vendor, rates, customers] = await Promise.all([
    getNotifySettings(db),
    db.order.findUnique({ where: { id: o.orderId }, select: { id: true, poNumber: true, client: true, endClient: true, project: true, docket: { select: { partyName: true } } } }),
    o.vendorId ? db.partyMaster.findUnique({ where: { id: o.vendorId }, select: { id: true, name: true, address: true, gstNo: true, emailQuality: true, emailPo: true, whatsapp: true, mobile: true, tolPlusMaxMm: true } }) : null,
    allRates(),
    db.partyMaster.findMany({ where: { partyTypes: { has: 'Customer' } }, select: { name: true, aliases: { select: { alias: true } } } }),
  ]);
  if (!order) throw new UserError('Order not found.');
  const lines = await poLines(db, o.orderId, o.indentId, vendor, o.receiptId);
  const keys = [...new Set(lines.map((l) => l.sectionKey))];
  const masters = await db.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, kgPerM: true } });
  return {
    settings,
    vendor,
    lines,
    scrapRate: pickRate(rates, 'SCRAP_RATE', null, o.date)?.value ?? null,
    stdKgPerM: Object.fromEntries(masters.map((m) => [m.sectionKey, m.kgPerM.toNumber()])),
    forbidden: [order.client, order.endClient, order.project, order.docket.partyName, order.poNumber, ...customers.flatMap((c) => [c.name, ...c.aliases.map((a) => a.alias)])].filter((x): x is string => !!x && x.trim().length >= 4),
    orderRef: `${order.poNumber}${order.client ? ` · ${order.client}` : ''}`,
  };
}

export interface ReceiptLike {
  id: number | null;
  orderId: number;
  indentId: number | null;
  vendorId: number | null;
  receiptNo: string;
  date: string;
  vehicleNo: string | null;
  invoiceNo: string | null;
  invoiceRate: number | null;
  millTc: boolean;
  /** Supply conditions at unloading (Satya 01-12-2026); false = failed. */
  bundlingOk?: boolean | null;
  spacersOk?: boolean | null;
  photoCount: number;
  lots: LotIn[];
}

/** Checks + vendor-safe facts of a receipt (persisted or a sample). No writes. */
export async function evaluateReceipt(db: Db, r: ReceiptLike, noticeNo: string, token: string) {
  const ctx = await context(db, { orderId: r.orderId, indentId: r.indentId, vendorId: r.vendorId, receiptId: r.id, date: r.date });
  const tol = ctx.vendor?.tolPlusMaxMm ?? ctx.settings.defaultTolPlusMaxMm;
  const items = runReceiptChecks({ date: r.date, millTc: r.millTc, invoiceRate: r.invoiceRate, bundlingOk: r.bundlingOk, spacersOk: r.spacersOk }, r.lots, ctx.lines, {
    tolPlusMm: tol,
    qtyTolPct: ctx.settings.qtyTolPct,
    underweightPct: ctx.settings.underweightPct,
    scrapRate: ctx.scrapRate,
    stdKgPerM: ctx.stdKgPerM,
    stepMm: await import('@/modules/rm/server/receiptWeight').then((m) => m.supplyStepMm()).catch(() => 0),
  });
  const used = ctx.lines.filter((l) => items.some((i) => i.lineId === l.id));
  const ref = (used.find((l) => l.orderRef) ?? ctx.lines.find((l) => l.orderRef))?.orderRef ?? null;
  const pl = used[0] ?? ctx.lines[0];
  const ackUrl = ackUrlOf(ctx.settings, token);
  const facts: NoticeFacts = {
    noticeNo,
    company: COMPANY,
    vendorName: ctx.vendor?.name ?? 'Supplier',
    poNo: ref ?? `awaited (our order ref. ${pl?.indentNo ?? '-'} dt 30-11-2026)`.replace(' dt 30-11-2026', pl?.orderDate ? ` dt ${pl.orderDate.split('-').reverse().join('-')}` : ''),
    poDate: ref ? ((used.find((l) => l.orderRef) ?? ctx.lines.find((l) => l.orderRef))?.orderDate ?? null) : null,
    grnNo: r.receiptNo,
    grnDate: r.date,
    vehicleNo: r.vehicleNo,
    invoiceNo: r.invoiceNo,
    items: items.map((i) => ({
      code: i.code,
      section: i.sectionLabel,
      orderedLengthMm: i.orderedLengthMm,
      orderedQty: i.orderedQty,
      receivedLengthMm: i.receivedLengthMm,
      receivedQty: i.receivedQty,
      orderedKg: i.orderedKg,
      receivedKg: i.receivedKg,
      discrepancy: i.discrepancy,
      decision: i.decision,
      debit: i.debit,
      debitWorking: i.debitWorking,
    })),
    decision: worstDecision(items.map((i) => i.decision)) ?? 'ON_HOLD',
    debitTotal: r2(items.reduce((a, i) => a + i.debit, 0)),
    photoUrls: Array.from({ length: r.photoCount }, (_, k) => `${ackUrl}#photo-${k + 1}`),
    ackUrl,
  };
  return { ctx, items, facts, tolPlusMm: tol };
}

// ---------------------------------------------------------------- sending + log

type MsgKind = 'NOTICE' | 'REMINDER' | 'FLAG' | 'DEBIT_NOTE';

async function logMsg(noticeId: number | null, vendorId: number | null, m: { channel: 'EMAIL' | 'WHATSAPP'; kind: MsgKind; to: string | null; cc?: string | null; subject?: string | null; body: string; template?: string | null; status: string; providerId?: string | null; error?: string | null }) {
  return prisma.vendorMessage.create({
    data: { noticeId, vendorId, channel: m.channel, kind: m.kind, toAddr: m.to, cc: m.cc ?? null, subject: m.subject ?? null, body: m.body, template: m.template ?? null, status: m.status, providerId: m.providerId ?? null, error: m.error ?? null, sentAt: m.status === 'SENT' ? new Date() : null },
  });
}

export async function sendEmail(o: { to: string[]; cc: string[]; subject: string; text: string; from: string | null; attachments?: { fileName: string; mimeType: string; base64: string }[]; ref: Record<string, unknown> }, blocked: string | null) {
  if (!o.to.length) return { status: 'NO_ADDRESS', error: 'no e-mail address in the vendor master / settings' };
  if (blocked) return { status: 'BLOCKED', error: blocked };
  if (!n8nConfigured()) return { status: 'FAILED', error: 'n8n mail not set up on this server' };
  try {
    const res = await callN8n<{ ok?: boolean; messageId?: string; error?: string }>(
      'ceebuild-send-mail',
      { from: o.from ?? undefined, to: o.to, cc: o.cc.filter((x) => !o.to.includes(x)), subject: o.subject, body: o.text, attachments: o.attachments ?? [], ref: o.ref },
      AbortSignal.timeout(60_000),
    );
    if (!res || res.ok === false) return { status: 'FAILED', error: res?.error ?? 'n8n refused' };
    return { status: 'SENT', providerId: res.messageId ?? null };
  } catch (e) {
    return { status: 'FAILED', error: (e as Error).message.slice(0, 300) };
  }
}

/** A WhatsApp channel is set up: WhatsApp Business (Meta template) or, else, the office Evolution API (plain text). */
const waReady = () => waBusinessConfigured() || evolutionConfigured();

/**
 * Vendor WhatsApp (fix 05-12-2026 "WhatsApp not configured"): WhatsApp Business template when that account is set up,
 * else the office Evolution API (the same number that sends the escalation alerts) with the notice text. Queued only
 * when neither is set up. The safety switch (VENDOR_NOTIFY + settings) is checked first, as before.
 */
async function sendWa(to: string | null, template: string, lang: string, params: string[], preview: string, blocked: string | null, noticeId: number | null = null) {
  if (!to) return { status: 'NO_ADDRESS', error: 'no WhatsApp number in the vendor master' };
  if (blocked) return { status: 'BLOCKED', error: `${blocked}${waReady() ? '' : '; WhatsApp not configured'}` };
  if (waBusinessConfigured()) {
    const r = await sendWaTemplate(to, template, lang, params);
    if (r.ok) return { status: 'SENT', providerId: r.id };
    return { status: r.notConfigured ? 'PENDING_NOT_CONFIGURED' : 'FAILED', error: r.notConfigured ? 'pending – WhatsApp not configured' : r.error };
  }
  if (evolutionConfigured()) {
    const [r] = await waQueue([to], preview, { kind: 'VENDOR_NOTICE', refTable: noticeId ? 'vendor_notices' : null, refId: noticeId }).catch((e: Error) => [{ to, ok: false, error: e.message, id: undefined }]);
    return r?.ok ? { status: 'SENT', providerId: r.id ?? null } : { status: 'FAILED', error: r?.error ?? 'WhatsApp (Evolution) failed' };
  }
  return { status: 'PENDING_NOT_CONFIGURED', error: 'pending – WhatsApp not configured (WhatsApp Business or EVOLUTION_API_KEY)' };
}

/** E-mail + WhatsApp of a notice (initial or reminder) to the vendor; cc purchase + GM. Logged. */
async function notifyVendor(noticeId: number, kind: 'NOTICE' | 'REMINDER', reminderNo = 0) {
  const n = await prisma.vendorNotice.findUnique({ where: { id: noticeId } });
  if (!n) throw new UserError('Notice not found.');
  const s = await getNotifySettings();
  const v = n.vendorId ? await prisma.partyMaster.findUnique({ where: { id: n.vendorId } }) : null;
  const facts = n.facts as unknown as NoticeFacts;
  const mail = renderNoticeEmail(facts, kind, reminderNo);
  const wa = renderWhatsApp(facts, kind);
  const forbidden = await forbiddenFor(n.orderId);
  const leaks = leaksIn([mail.subject, mail.text, wa.preview], forbidden);
  const blocked = leaks.length ? `blocked: our client / project name in the message (${leaks.join(', ')})` : notifyBlockedReason(s);
  const to = list(v?.emailQuality).length ? list(v?.emailQuality) : list(v?.emailPo);
  const cc = [...list(s.purchaseCc), ...list(s.gmCc)];
  const e = await sendEmail({ to, cc, subject: mail.subject, text: mail.text, from: s.fromEmail, ref: { kind: `VENDOR_${kind}`, noticeId, noticeNo: n.noticeNo } }, blocked);
  await logMsg(noticeId, n.vendorId, { channel: 'EMAIL', kind, to: to.join(', ') || null, cc: cc.join(', '), subject: mail.subject, body: mail.text, ...e });
  const w = await sendWa(v?.whatsapp || v?.mobile || null, kind === 'REMINDER' ? s.waReminderTemplate : s.waTemplate, s.waLang, wa.params, wa.preview, blocked, noticeId);
  await logMsg(noticeId, n.vendorId, { channel: 'WHATSAPP', kind, to: v?.whatsapp || v?.mobile || null, body: wa.preview, template: kind === 'REMINDER' ? s.waReminderTemplate : s.waTemplate, ...w });
  return { email: e.status, whatsapp: w.status, blocked };
}

async function forbiddenFor(orderId: number) {
  const [order, customers] = await Promise.all([
    prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, client: true, endClient: true, project: true, docket: { select: { partyName: true } } } }),
    prisma.partyMaster.findMany({ where: { partyTypes: { has: 'Customer' } }, select: { name: true, aliases: { select: { alias: true } } } }),
  ]);
  return [order?.client, order?.endClient, order?.project, order?.docket.partyName, order?.poNumber, ...customers.flatMap((c) => [c.name, ...c.aliases.map((a) => a.alias)])].filter((x): x is string => !!x && x.trim().length >= 4);
}

// ---------------------------------------------------------------- receipt trigger

/**
 * Run right after a receipt is saved (and on "Re-check"): the 7 checks against the PO line. Any
 * failure creates / refreshes the receipt's notice and notifies the vendor immediately (subject to
 * the safety switch). A notice already notified is refreshed but not sent twice.
 */
export async function checkReceiptAndNotify(receiptId: number, byName: string, opts: { notify?: boolean } = {}) {
  const r = await prisma.rmReceipt.findUnique({ where: { id: receiptId }, include: { lots: { orderBy: { id: 'asc' } } } });
  if (!r) throw new UserError('Receipt not found.');
  const weighed = await import('@/modules/rm/server/receiptWeight').then((m) => m.weighedKgOf(r.lots.map((l) => l.id))).catch(() => new Map<number, number>());
  const existing = await prisma.vendorNotice.findUnique({ where: { receiptId } });
  const token = existing?.token ?? randomBytes(24).toString('base64url');
  const noticeNo = existing?.noticeNo ?? `VN-${String(receiptId).padStart(5, '0')}`;
  const photos = Array.isArray(r.photos) ? (r.photos as unknown[]).length : 0;
  const { items, facts } = await evaluateReceipt(
    prisma,
    {
      id: r.id,
      orderId: r.orderId,
      indentId: r.indentId,
      vendorId: r.vendorId,
      receiptNo: r.receiptNo,
      date: ymd(r.receiptDate)!,
      vehicleNo: r.vehicleNo,
      invoiceNo: r.invoiceNo,
      invoiceRate: num(r.invoiceRate),
      millTc: !!r.millTcKey,
      bundlingOk: r.bundlingOk,
      spacersOk: r.spacersOk,
      photoCount: photos,
      lots: r.lots.map((l) => ({
        id: l.id,
        sectionKey: l.sectionKey,
        sectionLabel: l.sectionLabel ?? l.sectionKey,
        orderedLengthMm: l.orderedLengthMm,
        measuredLengthMm: l.measuredLengthMm,
        nos: l.nos,
        wtKg: num(l.wtKg),
        weighedKg: weighed.get(l.id) ?? null,
        indentLineId: l.indentLineId,
        mappingDecision: l.decision,
        mappingDebit: num(l.debitAmount),
      })),
    },
    noticeNo,
    token,
  );
  if (!items.length) {
    if (existing && existing.status === 'OPEN') {
      await prisma.$transaction([
        prisma.vendorNoticeItem.deleteMany({ where: { noticeId: existing.id } }),
        prisma.vendorNotice.update({ where: { id: existing.id }, data: { status: 'CLOSED', outcome: 'ACCEPTED', outcomeRemarks: 'Receipt corrected: all checks pass', outcomeByName: byName, outcomeAt: new Date() } }),
        prisma.editLog.create({ data: { tableName: 'vendor_notices', recordId: existing.id, fieldName: 'status', oldValue: 'OPEN', newValue: 'CLOSED (all checks pass after correction)', userName: byName } }),
      ]);
    }
    return { noticeId: existing?.id ?? null, items: 0, sent: null };
  }
  const data = {
    vendorId: r.vendorId,
    orderId: r.orderId,
    indentId: r.indentId,
    decision: facts.decision,
    debitAmount: facts.debitTotal || null,
    facts: facts as unknown as Prisma.InputJsonValue,
  };
  const notice = await prisma.$transaction(async (tx) => {
    const n = existing
      ? await tx.vendorNotice.update({ where: { id: existing.id }, data })
      : await tx.vendorNotice.create({ data: { ...data, receiptId, noticeNo, token, createdByName: byName } });
    await tx.vendorNoticeItem.deleteMany({ where: { noticeId: n.id } });
    await tx.vendorNoticeItem.createMany({ data: items.map((i: CheckItem) => itemRow(n.id, i)) });
    await tx.editLog.create({
      data: { tableName: 'vendor_notices', recordId: n.id, fieldName: existing ? 'checks (re-run)' : 'ALL_FIELDS', oldValue: existing ? existing.decision : 'NONE (New Record)', newValue: JSON.stringify({ receiptId, decision: facts.decision, debit: facts.debitTotal, checks: items.map((i) => i.code) }), userName: byName },
    });
    return n;
  });
  const already = await prisma.vendorMessage.count({ where: { noticeId: notice.id, kind: 'NOTICE', status: { in: ['SENT', 'PENDING_NOT_CONFIGURED'] } } });
  // A data correction re-run (opts.notify false) refreshes the notice and the vendor score but never messages the vendor.
  const sent = already || opts.notify === false ? null : await notifyVendor(notice.id, 'NOTICE');
  return { noticeId: notice.id, items: items.length, sent };
}

const itemRow = (noticeId: number, i: CheckItem) => ({
  noticeId,
  lotId: i.lotId,
  indentLineId: i.lineId,
  checkCode: i.code,
  sectionLabel: i.sectionLabel,
  orderedLengthMm: i.orderedLengthMm,
  receivedLengthMm: i.receivedLengthMm,
  orderedQty: i.orderedQty,
  receivedQty: i.receivedQty,
  orderedKg: i.orderedKg,
  receivedKg: i.receivedKg,
  discrepancy: i.discrepancy.slice(0, 1000),
  decision: i.decision,
  debitAmount: i.debit || null,
  detail: i.debitWorking ? { debitWorking: i.debitWorking } : undefined,
});

// ---------------------------------------------------------------- vendor acknowledgement (public link)

export async function noticeByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  return prisma.vendorNotice.findUnique({ where: { token } });
}

export async function acknowledgeNotice(token: string, input: Record<string, unknown>) {
  const n = await noticeByToken(token);
  if (!n) throw new UserError('This link is not valid.');
  if (n.status === 'CLOSED') throw new UserError('This discrepancy is already closed. Please contact our purchase team.');
  const name = String(input.name ?? '').trim().slice(0, 120);
  const response = String(input.response ?? '');
  const reply = String(input.reply ?? '').trim().slice(0, 2000);
  if (!name) throw new UserError('Please give your name.');
  if (!(VENDOR_RESPONSES as readonly string[]).includes(response)) throw new UserError('Please choose your response.');
  const now = new Date();
  await prisma.$transaction([
    prisma.vendorNotice.update({ where: { id: n.id }, data: { status: 'ACKNOWLEDGED', ackAt: n.ackAt ?? now, ackName: name, vendorResponse: response, vendorReply: reply || null } }),
    prisma.editLog.create({ data: { tableName: 'vendor_notices', recordId: n.id, fieldName: 'vendor acknowledgement', oldValue: n.vendorResponse, newValue: `${response} by ${name}${reply ? `: ${reply.slice(0, 500)}` : ''}`, userName: 'vendor (acknowledgement link)' } }),
  ]);
  return { ok: true };
}

// ---------------------------------------------------------------- outcome + debit note

async function nextDebitNoteNo(date: string) {
  const yy = date.slice(0, 4);
  const rows = await prisma.vendorNotice.findMany({ where: { debitNoteNo: { startsWith: `DN-${yy}-` } }, select: { debitNoteNo: true } });
  const max = rows.reduce((m, r) => Math.max(m, Number(r.debitNoteNo?.split('-')[2]) || 0), 0);
  return `DN-${yy}-${String(max + 1).padStart(4, '0')}`;
}

export async function debitNotePdfOf(noticeId: number) {
  const n = await prisma.vendorNotice.findUnique({ where: { id: noticeId } });
  if (!n || !n.debitNoteNo) throw new UserError('No debit note on this notice.');
  const v = n.vendorId ? await prisma.partyMaster.findUnique({ where: { id: n.vendorId }, select: { name: true, address: true, gstNo: true } }) : null;
  const facts = n.facts as unknown as NoticeFacts;
  const bytes = await renderDebitNotePdf({ dnNo: n.debitNoteNo, date: ymd(n.outcomeAt ?? new Date())!, company: COMPANY, vendor: { name: v?.name ?? facts.vendorName, address: v?.address ?? null, gstNo: v?.gstNo ?? null }, facts, amount: num(n.debitAmount) ?? 0 });
  return { fileName: `${n.debitNoteNo}.pdf`, bytes };
}

/** Close a notice: replaced / debit note raised / accepted. Debit note = PDF to the vendor + accounts. */
export async function setNoticeOutcome(noticeId: number, input: Record<string, unknown>, user: AuthUser) {
  const outcome = String(input.outcome ?? '');
  if (!(OUTCOMES as readonly string[]).includes(outcome)) throw new UserError('Choose Replaced, Debit note raised or Accepted.');
  const remarks = String(input.remarks ?? '').trim().slice(0, 1000) || null;
  const n = await prisma.vendorNotice.findUnique({ where: { id: noticeId }, include: { items: true } });
  if (!n) throw new UserError('Notice not found.');
  if (n.status === 'CLOSED') throw new UserError(`Notice ${n.noticeNo} is already closed (${n.outcome}).`);
  const debit = num(n.debitAmount) ?? 0;
  if (outcome === 'DEBIT_NOTE' && !(debit > 0)) throw new UserError('This notice has no debit value: choose Replaced or Accepted.');
  // Puja 25-12-2026 (material receipt rule): the supplier hears first – a debit note only after the notice went out and
  // the supplier replied or VENDOR_DEBIT_WAIT_DAYS passed.
  if (outcome === 'DEBIT_NOTE') {
    const sentMsg = await prisma.vendorMessage.count({ where: { noticeId, kind: 'NOTICE' } });
    if (!sentMsg) throw new UserError('Send the discrepancy notice to the supplier first – a debit note only after the supplier has been told.');
    const { execSettings } = await import('@/modules/orderExec/server/common');
    const wait = Number(((await execSettings()) as Record<string, string>).VENDOR_DEBIT_WAIT_DAYS ?? 3) || 0;
    const waited = (Date.now() - n.createdAt.getTime()) / 86_400_000;
    if (!n.ackAt && waited < wait) throw new UserError(`Supplier has not replied yet – the debit note can be raised after ${wait} days from the notice (${Math.ceil(wait - waited)} more), or once the supplier replies.`);
  }
  const today = new Date().toISOString().slice(0, 10);
  const dnNo = outcome === 'DEBIT_NOTE' ? await nextDebitNoteNo(today) : null;
  await prisma.$transaction(async (tx) => {
    await tx.vendorNotice.update({ where: { id: noticeId }, data: { status: 'CLOSED', outcome, outcomeRemarks: remarks, outcomeByName: user.name, outcomeAt: new Date(), debitNoteNo: dnNo } });
    await tx.editLog.create({ data: { tableName: 'vendor_notices', recordId: noticeId, fieldName: 'outcome', oldValue: n.status, newValue: `${outcome}${dnNo ? ` ${dnNo} Rs ${debit}` : ''}${remarks ? `: ${remarks}` : ''}`, ...auditUser(user) } });
    if (dnNo) {
      const lotIds = n.items.filter((i) => (num(i.debitAmount) ?? 0) > 0 && i.lotId).map((i) => i.lotId!);
      for (const id of lotIds) {
        const lot = await tx.rmReceiptLot.findUnique({ where: { id }, select: { debitNoteNo: true } });
        if (lot && !lot.debitNoteNo) {
          await tx.rmReceiptLot.update({ where: { id }, data: { debitNoteNo: dnNo } });
          await tx.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: id, fieldName: 'debit_note_no', oldValue: null, newValue: dnNo, ...auditUser(user) } });
        }
      }
    }
  });
  let mail: string | null = null;
  if (dnNo) {
    const pdf = await debitNotePdfOf(noticeId);
    if (s3Configured) {
      const key = `vendor/debit-notes/${dnNo}.pdf`;
      await putObject(key, Buffer.from(pdf.bytes), 'application/pdf');
      await prisma.vendorNotice.update({ where: { id: noticeId }, data: { debitNoteKey: key } });
    }
    const s = await getNotifySettings();
    const v = n.vendorId ? await prisma.partyMaster.findUnique({ where: { id: n.vendorId } }) : null;
    const facts = n.facts as unknown as NoticeFacts;
    const m = renderDebitNoteEmail(facts, dnNo, debit);
    const leaks = leaksIn([m.subject, m.text], await forbiddenFor(n.orderId));
    const blocked = leaks.length ? `blocked: client name in the debit note mail (${leaks.join(', ')})` : notifyBlockedReason(s);
    const to = list(v?.emailPo).length ? list(v?.emailPo) : list(v?.emailQuality);
    const cc = [...list(s.accountsEmail), ...list(s.purchaseCc)];
    const e = await sendEmail({ to, cc, subject: m.subject, text: m.text, from: s.fromEmail, attachments: [{ fileName: pdf.fileName, mimeType: 'application/pdf', base64: Buffer.from(pdf.bytes).toString('base64') }], ref: { kind: 'VENDOR_DEBIT_NOTE', noticeId, dnNo } }, blocked);
    await logMsg(noticeId, n.vendorId, { channel: 'EMAIL', kind: 'DEBIT_NOTE', to: to.join(', ') || null, cc: cc.join(', '), subject: m.subject, body: m.text, ...e, error: [e.error, list(s.accountsEmail).length ? null : 'accounts e-mail not set in vendor notification settings'].filter(Boolean).join('; ') || null });
    mail = e.status;
  }
  return { id: noticeId, debitNoteNo: dnNo, mail };
}

// ---------------------------------------------------------------- hourly follow-up (n8n)

/**
 * n8n hourly → /api/n8n/vendor-reminders: unacknowledged notices older than the reminder window get
 * a reminder (e-mail + WhatsApp) and the first one is flagged to the GM. WhatsApp messages queued
 * while WhatsApp Business was not configured go out once it is.
 */
export async function runVendorReminders(now = new Date()) {
  const s = await getNotifySettings();
  const open = await prisma.vendorNotice.findMany({ where: { status: 'OPEN', ackAt: null } });
  const out: { noticeNo: string; reminder: number; flagged: boolean; email: string; whatsapp: string }[] = [];
  for (const n of open) {
    const d = reminderDue(n, now, s.reminderHours);
    if (!d.due) continue;
    const r = await notifyVendor(n.id, 'REMINDER', d.reminderNo);
    if (d.flag) {
      const facts = n.facts as unknown as NoticeFacts;
      const order = await prisma.order.findUnique({ where: { id: n.orderId }, select: { poNumber: true, client: true } });
      const f = renderFlagEmail(facts, `${order?.poNumber ?? n.orderId}${order?.client ? ` (${order.client})` : ''}`, s.reminderHours);
      const to = list(s.gmCc);
      const e = await sendEmail({ to, cc: list(s.purchaseCc), subject: f.subject, text: f.text, from: s.fromEmail, ref: { kind: 'VENDOR_FLAG', noticeId: n.id } }, notifyBlockedReason(s));
      await logMsg(n.id, n.vendorId, { channel: 'EMAIL', kind: 'FLAG', to: to.join(', ') || null, cc: s.purchaseCc, subject: f.subject, body: f.text, ...e });
    }
    await prisma.vendorNotice.update({ where: { id: n.id }, data: { reminders: d.reminderNo, lastReminderAt: now, ...(d.flag ? { flaggedAt: now } : {}) } });
    await prisma.editLog.create({ data: { tableName: 'vendor_notices', recordId: n.id, fieldName: 'reminder', oldValue: String(n.reminders), newValue: `reminder ${d.reminderNo}${d.flag ? ' + flagged to GM' : ''} (email ${r.email}, WhatsApp ${r.whatsapp})`, userName: 'n8n (vendor reminders)' } });
    out.push({ noticeNo: n.noticeNo, reminder: d.reminderNo, flagged: d.flag, email: r.email, whatsapp: r.whatsapp });
  }
  // Queued WhatsApp (not configured at the time) – last 7 days only.
  let flushed = 0;
  if (waReady() && !notifyBlockedReason(s)) {
    const queued = await prisma.vendorMessage.findMany({ where: { channel: 'WHATSAPP', status: 'PENDING_NOT_CONFIGURED', createdAt: { gte: new Date(now.getTime() - 7 * 86400_000) } } });
    for (const m of queued) {
      const n = m.noticeId ? await prisma.vendorNotice.findUnique({ where: { id: m.noticeId } }) : null;
      if (!n || !m.toAddr) continue;
      const wa = renderWhatsApp(n.facts as unknown as NoticeFacts, m.kind === 'REMINDER' ? 'REMINDER' : 'NOTICE');
      const r = await sendWa(m.toAddr, m.template ?? s.waTemplate, s.waLang, wa.params, wa.preview, null);
      await prisma.vendorMessage.update({ where: { id: m.id }, data: r.status === 'SENT' ? { status: 'SENT', providerId: r.providerId ?? null, sentAt: new Date(), error: null } : { status: r.status, error: r.error ?? null } });
      if (r.status === 'SENT') flushed++;
    }
  }
  return { open: open.length, reminders: out.length, flushedWhatsApp: flushed, results: out };
}
