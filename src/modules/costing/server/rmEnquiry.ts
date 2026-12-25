import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { sectionKey } from '@/lib/bom/parse';
import { pickRate, type RateRow } from '@/lib/costing/calc';
import { INDEX_FAMILIES, RM_FIRM_MAX_DAYS_DEFAULT, baseRate, famOf, firmRate, isRegularSupplier, staleSteelFamilies, type RmBasis } from '@/lib/costing/rmRate';
import { RM_ENQUIRY_TEMPLATE, checkRmQuote, enquiryIdOf, enquiryMail, lowerWins, overdueReplies, type QuoteLineIn } from '@/lib/costing/rmQuote';
import { parseFeedDate } from '@/lib/costing/rateFeed';
import { allRates } from './master';
import { rmPlanSettings } from './rmSettings';

// Steel rate enquiry + replies (Puja 06-12-2026, "Steel rate logic" parts 4–5).
//  - Daily job: stale firm rate per family + no open enquiry -> one enquiry, one mail per regular supplier.
//  - The app never sends mail: n8n (Gmail node on Puja's Laser mailbox) picks QUEUED mails from GET
//    /api/n8n/rm-enquiries and confirms with POST. Auto-send = plan setting RM_ENQUIRY_AUTOSEND AND the template
//    approved by Puja (RM_ENQUIRY_TEMPLATE.approved); otherwise DRAFT with a Send button on Purchase home.
//  - Replies (POST /api/n8n/rm-quote, or typed by Purchase): checked by checkRmQuote(); all pass = new RM_RATE QUOTE
//    row (lower of the regulars wins), else PENDING for Puja (approval queue source "rmquote").
// Tables from migration 20261210120000_rm_rate_enquiry: every read has a .catch() so the app works before it.

const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const dmy = (ymd: string) => ymd.split('-').reverse().join('-');
const ymdOf = (d: Date) => d.toISOString().slice(0, 10);
const OWNER = 'Purchase – Baptu';
const OPEN = ['DRAFT', 'QUEUED', 'SENT'];

type Who = { id: number | null; name: string };
const log = (tableName: string, recordId: number, fieldName: string, oldValue: string | null, newValue: string, who: Who) =>
  prisma.editLog.create({ data: { tableName, recordId, fieldName, oldValue, newValue: newValue.slice(0, 4000), userId: who.id || null, userName: who.name } });

interface Ctx {
  rates: RateRow[];
  regulars: string[];
  autoSend: boolean;
  today: string;
  maxDays: number;
  maxMovePct: number;
  minMt: number;
  waitDays: number;
}

async function ctx(today = istToday()): Promise<Ctx> {
  const [rates, s] = await Promise.all([allRates(), rmPlanSettings()]);
  const v = (k: Parameters<typeof pickRate>[1], d: number) => pickRate(rates, k, null, today)?.value ?? d;
  return {
    rates,
    regulars: s.regulars,
    autoSend: s.enquiryAutoSend,
    today,
    maxDays: v('RM_FIRM_MAX_DAYS', RM_FIRM_MAX_DAYS_DEFAULT),
    maxMovePct: v('RM_AUTO_MAX_MOVE_PCT', 5),
    minMt: v('RM_ENQUIRY_MIN_MT', 10),
    waitDays: v('RM_REPLY_WAIT_DAYS', 3),
  };
}

// ------------------------------------------------------------------ rows

export interface EnquiryRow {
  id: number;
  families: string[];
  sizes: Record<string, string[]>;
  qtyMt: number;
  suppliers: string[];
  status: string;
  templateVersion: string | null;
  note: string | null;
  createdAt: string;
  sentAt: string | null;
}
export interface MailRow {
  id: number;
  enquiryId: number;
  supplier: string;
  toEmail: string | null;
  subject: string;
  body: string;
  status: string;
  sentAt: string | null;
  repliedAt: string | null;
  error: string | null;
  resendCount: number;
}
export interface QuoteRow {
  id: number;
  enquiryId: number | null;
  supplier: string;
  via: string;
  receivedOn: string;
  subjectKey: string;
  subjectLabel: string | null;
  rateIn: number | null;
  rateNet: number | null;
  lastFirm: number | null;
  movePct: number | null;
  notes: string[];
  fails: string[];
  status: string;
  costRateId: number | null;
  decidedBy: string | null;
  decisionRemark: string | null;
  createdAt: string;
}

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const iso = (d: Date | null) => (d ? d.toISOString() : null);

async function enquiries(where: 'OPEN' | 'ALL' = 'ALL', ids?: number[]): Promise<EnquiryRow[]> {
  const rows = await prisma
    .$queryRaw<{ id: number; families: string[]; sizes: Record<string, string[]>; qty_mt: unknown; suppliers: string[]; status: string; template_version: string | null; note: string | null; created_at: Date; sent_at: Date | null }[]>`
      SELECT id, families, sizes, qty_mt, suppliers, status, template_version, note, created_at, sent_at FROM rm_rate_enquiries
      WHERE (${where} = 'ALL' OR status = ANY(${OPEN})) AND (${ids ?? null}::int[] IS NULL OR id = ANY(${ids ?? []}::int[]))
      ORDER BY id DESC LIMIT 200`
    .catch(() => []);
  return rows.map((r) => ({ id: r.id, families: r.families, sizes: r.sizes ?? {}, qtyMt: Number(r.qty_mt), suppliers: r.suppliers, status: r.status, templateVersion: r.template_version, note: r.note, createdAt: r.created_at.toISOString(), sentAt: iso(r.sent_at) }));
}

async function mails(enquiryIds: number[]): Promise<MailRow[]> {
  if (!enquiryIds.length) return [];
  const rows = await prisma
    .$queryRaw<{ id: number; enquiry_id: number; supplier: string; to_email: string | null; subject: string; body: string; status: string; sent_at: Date | null; replied_at: Date | null; error: string | null; resend_count: number }[]>`
      SELECT id, enquiry_id, supplier, to_email, subject, body, status, sent_at, replied_at, error, resend_count FROM rm_rate_enquiry_mails WHERE enquiry_id = ANY(${enquiryIds}::int[]) ORDER BY id`
    .catch(() => []);
  return rows.map((r) => ({ id: r.id, enquiryId: r.enquiry_id, supplier: r.supplier, toEmail: r.to_email, subject: r.subject, body: r.body, status: r.status, sentAt: iso(r.sent_at), repliedAt: iso(r.replied_at), error: r.error, resendCount: r.resend_count }));
}

async function quotes(where: { status?: string[]; ids?: number[]; limit?: number } = {}): Promise<QuoteRow[]> {
  const rows = await prisma
    .$queryRaw<{ id: number; enquiry_id: number | null; supplier: string; via: string; received_on: Date; subject_key: string; subject_label: string | null; rate_in: unknown; rate_net: unknown; last_firm: unknown; move_pct: unknown; notes: string[]; fails: string[]; status: string; cost_rate_id: number | null; decided_by_name: string | null; decision_remark: string | null; created_at: Date }[]>`
      SELECT id, enquiry_id, supplier, via, received_on, subject_key, subject_label, rate_in, rate_net, last_firm, move_pct, notes, fails, status, cost_rate_id, decided_by_name, decision_remark, created_at
      FROM rm_rate_quotes
      WHERE (${where.status ?? null}::text[] IS NULL OR status = ANY(${where.status ?? []}::text[])) AND (${where.ids ?? null}::int[] IS NULL OR id = ANY(${where.ids ?? []}::int[]))
      ORDER BY id DESC LIMIT ${where.limit ?? 200}`
    .catch(() => []);
  return rows.map((r) => ({
    id: r.id,
    enquiryId: r.enquiry_id,
    supplier: r.supplier,
    via: r.via,
    receivedOn: ymdOf(r.received_on),
    subjectKey: r.subject_key,
    subjectLabel: r.subject_label,
    rateIn: n(r.rate_in),
    rateNet: n(r.rate_net),
    lastFirm: n(r.last_firm),
    movePct: n(r.move_pct),
    notes: r.notes ?? [],
    fails: r.fails ?? [],
    status: r.status,
    costRateId: r.cost_rate_id,
    decidedBy: r.decided_by_name,
    decisionRemark: r.decision_remark,
    createdAt: r.created_at.toISOString(),
  }));
}

/** E-mail of a supplier from the vendor master (party_master.email_po), matched on the first word of the name. */
export async function supplierEmails(suppliers: string[]): Promise<Map<string, string | null>> {
  const rows = await prisma.$queryRaw<{ name: string; email_po: string | null }[]>`SELECT name, email_po FROM party_master WHERE active AND email_po IS NOT NULL AND btrim(email_po) <> ''`.catch(() => []);
  return new Map(suppliers.map((s) => [s, rows.find((r) => isRegularSupplier(r.name, [s]))?.email_po?.trim() ?? null]));
}

// ------------------------------------------------------------------ daily job

/**
 * Daily (scheduler "rm-rate-enquiry"): families whose firm rate is older than RM_FIRM_MAX_DAYS and that are in no
 * open enquiry -> one enquiry for all of them, one mail per regular supplier. Open enquiries whose families all have
 * a fresh firm rate again are closed. Idempotent: a second run the same day finds the open enquiry.
 */
export async function runRmRateEnquiry(by = 'Scheduler (automatic)') {
  const c = await ctx();
  const who: Who = { id: null, name: by };
  const open = await enquiries('OPEN');
  // Close open enquiries whose families are all firm again.
  const stale = staleSteelFamilies(c.rates, c.today, { regulars: c.regulars, maxDays: c.maxDays });
  const staleSet = new Set(stale.map((s) => s.family));
  let closed = 0;
  for (const e of open) {
    if (e.families.some((f) => staleSet.has(f))) continue;
    const done = await prisma.$executeRaw`UPDATE rm_rate_enquiries SET status = 'CLOSED', closed_at = now(), closed_reason = 'Firm rate received for every family' WHERE id = ${e.id} AND status = ANY(${OPEN})`.catch(() => 0);
    if (done) {
      await prisma.$executeRaw`UPDATE rm_rate_enquiry_mails SET status = 'CANCELLED' WHERE enquiry_id = ${e.id} AND status IN ('DRAFT', 'QUEUED')`.catch(() => 0);
      await log('rm_rate_enquiries', e.id, 'status', e.status, 'CLOSED – firm rate received for every family (Auto – rule followed)', who);
      closed++;
    }
  }
  const covered = new Set(open.filter((e) => e.families.some((f) => staleSet.has(f))).flatMap((e) => e.families));
  const families = stale.map((s) => s.family).filter((f) => !covered.has(f));
  if (!families.length) return { created: null, closed, stale: [...staleSet], note: stale.length ? 'Every stale family already has an open enquiry.' : 'No steel family is stale.' };
  const tableOk = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('rm_rate_enquiries') IS NOT NULL AS ok`.catch(() => [{ ok: false }]);
  if (!tableOk[0]?.ok) return { created: null, closed, stale: families, note: 'Migration 20261210120000_rm_rate_enquiry not applied – no enquiry made.' };

  const items = await prisma.rmPurchaseItem.findMany({ where: { active: true, category: { in: families } }, orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }] });
  const sizes = Object.fromEntries(families.map((f) => [f, items.filter((i) => i.category === f).map((i) => i.label)]));
  const send = c.autoSend && RM_ENQUIRY_TEMPLATE.approved;
  const [{ id }] = await prisma.$queryRaw<{ id: number }[]>`
    INSERT INTO rm_rate_enquiries (families, sizes, qty_mt, suppliers, status, template_version, note, created_by_name)
    VALUES (${families}::text[], ${JSON.stringify(sizes)}::jsonb, ${c.minMt}, ${c.regulars}::text[], ${send ? 'QUEUED' : 'DRAFT'}, ${RM_ENQUIRY_TEMPLATE.version},
            ${stale.filter((s) => families.includes(s.family)).map((s) => `${s.family}: ${s.base.label}, ${s.base.ageDays} days`).join('; ')}, ${by})
    RETURNING id`;
  const emails = await supplierEmails(c.regulars);
  for (const sup of c.regulars) {
    const m = enquiryMail({ id, supplier: sup, families, sizes, qtyMt: c.minMt, date: dmy(c.today), replyDays: c.waitDays });
    const to = emails.get(sup) ?? null;
    const status = !to ? 'NO_EMAIL' : send ? 'QUEUED' : 'DRAFT';
    await prisma.$executeRaw`INSERT INTO rm_rate_enquiry_mails (enquiry_id, supplier, to_email, subject, body, status, queued_at, queued_by_name)
      VALUES (${id}, ${sup}, ${to}, ${m.subject}, ${m.body}, ${status}, ${status === 'QUEUED' ? new Date() : null}, ${status === 'QUEUED' ? by : null})`;
  }
  const why = send
    ? 'Auto – rule followed: 10 MT steel enquiry, template approved 06-12-2026 – queued for n8n (Laser mailbox)'
    : c.autoSend
      ? `Kept as DRAFT – the enquiry text (${RM_ENQUIRY_TEMPLATE.version}) is not approved by Puja yet; Send on Purchase home`
      : 'Kept as DRAFT – RM_ENQUIRY_AUTOSEND is off; Send on Purchase home';
  await log('rm_rate_enquiries', id, 'ALL_FIELDS', 'NONE (New Record)', `${families.join(', ')} · ${c.minMt} MT · ${c.regulars.join(', ')} · ${why}`, who);
  return { created: id, closed, families, queued: send, note: why };
}

// ------------------------------------------------------------------ sending (n8n)

/** Send button on Purchase home: a DRAFT (or failed) mail of an enquiry -> QUEUED for n8n. mailId null = all of the enquiry. */
export async function queueEnquiry(enquiryId: number, mailId: number | null, user: AuthUser, resend = false) {
  const ms = (await mails([enquiryId])).filter((m) => (mailId === null || m.id === mailId) && (resend ? ['SENT', 'FAILED', 'DRAFT'].includes(m.status) : ['DRAFT', 'FAILED'].includes(m.status)));
  if (!ms.length) throw new UserError('Nothing to send – no draft mail with an e-mail address on this enquiry.');
  let queued = 0;
  for (const m of ms) {
    if (!m.toEmail) continue;
    await prisma.$executeRaw`UPDATE rm_rate_enquiry_mails SET status = 'QUEUED', queued_at = now(), queued_by_name = ${user.name}, error = NULL, resend_count = resend_count + ${resend ? 1 : 0} WHERE id = ${m.id}`;
    await log('rm_rate_enquiry_mails', m.id, 'status', m.status, `QUEUED for n8n (Laser mailbox) by ${user.name}${resend ? ' – resend, no reply' : ''}`, { id: user.id, name: user.name });
    queued++;
  }
  if (!queued) throw new UserError('No e-mail address for this supplier – add it in the vendor master (PO e-mail).');
  await prisma.$executeRaw`UPDATE rm_rate_enquiries SET status = 'QUEUED' WHERE id = ${enquiryId} AND status = 'DRAFT'`;
  return `${queued} mail(s) queued – n8n sends them from the Laser mailbox.`;
}

/** GET /api/n8n/rm-enquiries: mails n8n must send now (Laser mailbox only). */
export async function mailsForN8n() {
  const rows = await prisma
    .$queryRaw<{ id: number; enquiry_id: number; supplier: string; to_email: string; subject: string; body: string; queued_at: Date | null }[]>`
      SELECT id, enquiry_id, supplier, to_email, subject, body, queued_at FROM rm_rate_enquiry_mails WHERE status = 'QUEUED' AND to_email IS NOT NULL ORDER BY id LIMIT 50`
    .catch(() => []);
  return {
    mailbox: 'laser',
    note: 'Send only from Puja\'s Laser mailbox (never info@thepptsolution.com), then POST { mailId, status: "SENT", messageId, threadId } or { mailId, status: "FAILED", error }.',
    mails: rows.map((r) => ({ mailId: r.id, enquiryId: r.enquiry_id, supplier: r.supplier, to: r.to_email, subject: r.subject, body: r.body, queuedAt: iso(r.queued_at) })),
  };
}

/** POST /api/n8n/rm-enquiries: n8n confirms a mail sent (or failed). Idempotent. */
export async function markMailFromN8n(body: Record<string, unknown>) {
  const mailId = Number(body.mailId);
  if (!Number.isInteger(mailId) || mailId <= 0) throw new UserError('mailId is needed.');
  const status = String(body.status ?? 'SENT').toUpperCase();
  if (status !== 'SENT' && status !== 'FAILED') throw new UserError('status must be SENT or FAILED.');
  const from = String(body.from ?? '').trim().toLowerCase();
  if (from && /thepptsolution\.com$/.test(from)) throw new UserError('Steel enquiries go only from the Laser mailbox – not info@thepptsolution.com.');
  const [m] = await prisma.$queryRaw<{ id: number; enquiry_id: number; status: string }[]>`SELECT id, enquiry_id, status FROM rm_rate_enquiry_mails WHERE id = ${mailId}`;
  if (!m) throw new UserError(`Mail ${mailId} not found.`);
  if (m.status === 'SENT' && status === 'SENT') return { mailId, status: 'SENT', unchanged: true };
  const who: Who = { id: null, name: 'n8n (automatic)' };
  if (status === 'SENT') {
    await prisma.$executeRaw`UPDATE rm_rate_enquiry_mails SET status = 'SENT', sent_at = now(), message_id = ${String(body.messageId ?? '') || null}, thread_id = ${String(body.threadId ?? '') || null}, error = NULL WHERE id = ${mailId}`;
    await prisma.$executeRaw`UPDATE rm_rate_enquiries SET status = 'SENT', sent_at = COALESCE(sent_at, now()) WHERE id = ${m.enquiry_id} AND status IN ('DRAFT', 'QUEUED')`;
  } else {
    await prisma.$executeRaw`UPDATE rm_rate_enquiry_mails SET status = 'FAILED', error = ${String(body.error ?? 'not sent').slice(0, 500)} WHERE id = ${mailId}`;
  }
  await log('rm_rate_enquiry_mails', mailId, 'status', m.status, status === 'SENT' ? `SENT by n8n (Laser mailbox)${body.messageId ? ` message ${String(body.messageId)}` : ''}` : `FAILED: ${String(body.error ?? '')}`, who);
  return { mailId, status };
}

// ------------------------------------------------------------------ replies

export interface QuoteIn {
  enquiry?: unknown;
  supplier?: unknown;
  from?: unknown;
  date?: unknown;
  via?: unknown;
  messageId?: unknown;
  lines?: unknown;
}

/**
 * One supplier reply (n8n, [CB-RATE-<id>] in the subject) or an offer typed by Purchase (WhatsApp). Every line is
 * checked; all pass and within ±RM_AUTO_MAX_MOVE_PCT = new RM_RATE QUOTE row ("Auto – rule followed"), unless another
 * regular quoted lower in the same enquiry; else PENDING for Puja with the reasons.
 */
export async function ingestRmQuote(body: QuoteIn, who: Who) {
  const c = await ctx();
  const enquiryId = enquiryIdOf(body.enquiry);
  const from = String(body.from ?? '').trim().toLowerCase() || null;
  let supplier = String(body.supplier ?? '').trim();
  let mailId: number | null = null;
  if (enquiryId) {
    const ms = await mails([enquiryId]);
    if (!ms.length && !(await enquiries('ALL', [enquiryId])).length) throw new UserError(`Enquiry CB-RATE-${enquiryId} not found.`);
    const dom = from?.split('@')[1] ?? null;
    const hit = ms.find((m) => from && m.toEmail && m.toEmail.toLowerCase().split(/[,;\s]+/).some((e) => e === from || (dom && e.endsWith(`@${dom}`)))) ?? ms.find((m) => supplier && isRegularSupplier(supplier, [m.supplier]));
    if (hit) {
      supplier = hit.supplier;
      mailId = hit.id;
    }
  }
  if (!supplier) throw new UserError('Supplier is needed (name, or the reply sender matching the enquiry mail).');
  // Puja 25-12-2026: a reply to a regular-items enquiry (same [CB-RATE-<id>] tag, same n8n path) goes to its own check.
  if (enquiryId) {
    const fam = await prisma.$queryRaw<{ families: string[] }[]>`SELECT families FROM rm_rate_enquiries WHERE id = ${enquiryId}`.catch(() => []);
    if (fam[0]?.families.includes('REGULAR_ITEMS')) return (await import('./regularItems')).ingestRegularQuote(enquiryId, supplier, mailId, body, who);
  }
  const date = (body.date ? parseFeedDate(body.date) : null) ?? c.today;
  if (date > c.today) throw new UserError(`Date ${date} is in the future.`);
  const via = ['MAIL', 'WHATSAPP', 'MANUAL'].includes(String(body.via ?? '').toUpperCase()) ? String(body.via).toUpperCase() : 'MAIL';
  const lines = Array.isArray(body.lines) ? (body.lines as QuoteLineIn[]) : [];
  if (!lines.length || lines.length > 60) throw new UserError('Send 1 to 60 quoted lines.');
  const regular = isRegularSupplier(supplier, c.regulars);
  const freightMt = pickRate(c.rates, 'FREIGHT_MT', 'WEST BENGAL', date)?.value ?? null;
  const onList = new Set((await prisma.rmPurchaseItem.findMany({ select: { sectionKey: true } })).map((i) => i.sectionKey));
  const out: { line: number; subject: string | null; status: string; rate: number | null; id?: number; fails: string[]; notes: string[] }[] = [];
  for (const [i, l] of lines.entries()) {
    const fam = l.family ? famOf(String(l.family).toUpperCase()) : null;
    const sk = l.size ? sectionKey(String(l.size)) : null;
    const subject = sk && onList.has(sk) ? sk : !l.size && fam && (INDEX_FAMILIES as readonly string[]).includes(fam) ? fam : null;
    const last = subject ? firmRate(c.rates, subject, date, { regulars: c.regulars, maxDays: c.maxDays }) : null;
    const chk = checkRmQuote(l, { lastFirm: last?.row.value ?? null, maxMovePct: c.maxMovePct, minQtyMt: c.minMt, freightMt });
    const fails = [...chk.fails];
    if (!subject) fails.unshift(l.size ? `Size "${String(l.size)}" is not on the RM purchase list.` : 'Neither a size nor a steel family (CHANNEL / ANGLE / FLAT / ROD) given.');
    if (!regular) fails.push(`${supplier} is not a regular supplier (${c.regulars.join(', ')}) – Puja approves.`);
    let status = fails.length ? 'PENDING' : 'AUTO';
    const subjKey = subject ?? sk ?? (String(l.size ?? l.family ?? '?').slice(0, 60) || '?');
    const notes = [...chk.notes];
    if (status === 'AUTO' && chk.rate !== null) {
      // Lower of the regulars: another regular's accepted quote for the same size / family in this enquiry (or the same day).
      const others = await prisma.$queryRaw<{ supplier: string; rate_net: unknown }[]>`
        SELECT supplier, rate_net FROM rm_rate_quotes WHERE subject_key = ${subjKey} AND status IN ('AUTO', 'APPROVED') AND supplier <> ${supplier}
          AND (${enquiryId}::int IS NOT NULL AND enquiry_id = ${enquiryId} OR ${enquiryId}::int IS NULL AND received_on = ${date}::date)`.catch(() => []);
      const lw = lowerWins(chk.rate, others.map((o) => ({ supplier: o.supplier, rate: Number(o.rate_net) })).filter((o) => isRegularSupplier(o.supplier, c.regulars)));
      if (!lw.wins) {
        status = 'AUTO_NOT_LOWER';
        notes.push(`${lw.by!.supplier} quoted lower (${lw.by!.rate}) – that stays the base`);
      }
    }
    const raw = JSON.stringify({ ...l, supplier, from, via, date });
    const dup = await prisma.$queryRaw<{ id: number; status: string }[]>`
      SELECT id, status FROM rm_rate_quotes WHERE supplier = ${supplier} AND subject_key = ${subjKey} AND received_on = ${date}::date
        AND rate_in IS NOT DISTINCT FROM ${chk.rawRate}::numeric AND COALESCE(message_id, '') = ${String(body.messageId ?? '')}`.catch(() => []);
    if (dup.length) {
      out.push({ line: i + 1, subject: subjKey, status: 'DUPLICATE', rate: chk.rate, id: dup[0].id, fails: [], notes: [] });
      continue;
    }
    const res = await prisma.$transaction(async (tx) => {
      let costRateId: number | null = null;
      if (status === 'AUTO' && chk.rate !== null) {
        const row = await tx.costRate.create({
          data: { kind: 'RM_RATE', subject: subjKey, value: chk.rate, unit: 'Rs/kg', effectiveFrom: new Date(`${date}T00:00:00Z`), source: `Reply to CB-RATE-${enquiryId ?? '–'} (${via.toLowerCase()})${notes.length ? `; ${notes.join('; ')}` : ''}`.slice(0, 300), rateType: 'QUOTE', supplier: supplier.slice(0, 150), owner: OWNER, createdByName: who.name },
        });
        costRateId = row.id;
        await tx.editLog.create({ data: { tableName: 'cost_rates', recordId: row.id, fieldName: `RM_RATE ${subjKey}`, oldValue: last ? `${last.row.value} Rs/kg from ${last.row.effectiveFrom} [${last.row.rateType ?? ''}]` : 'NONE (New Record)', newValue: `${chk.rate} Rs/kg from ${date} [QUOTE] ${supplier} – Auto – rule followed (CB-RATE-${enquiryId ?? '–'}, move ${chk.movePct ?? '–'} %)`, userId: who.id || null, userName: who.name } });
      }
      const [q] = await tx.$queryRaw<{ id: number }[]>`
        INSERT INTO rm_rate_quotes (enquiry_id, mail_id, supplier, from_email, via, message_id, received_on, subject_key, subject_label, rate_in, rate_net, gst, basis, tc, validity_days, min_qty_mt, last_firm, move_pct, notes, fails, status, cost_rate_id, raw, created_by_name)
        VALUES (${enquiryId}, ${mailId}, ${supplier}, ${from}, ${via}, ${String(body.messageId ?? '') || null}, ${date}::date, ${subjKey}, ${l.size ? String(l.size).slice(0, 80) : (fam ?? null)},
                ${chk.rawRate}, ${chk.rate}, ${l.gst ? String(l.gst).slice(0, 30) : null}, ${l.basis ? String(l.basis).slice(0, 30) : null},
                ${typeof l.tc === 'boolean' ? l.tc : l.tc == null ? null : /^(y|yes|true|1)$/i.test(String(l.tc))}, ${l.validityDays == null || l.validityDays === '' ? null : Math.round(Number(l.validityDays)) || null},
                ${l.minQtyMt == null || l.minQtyMt === '' ? null : Number(l.minQtyMt) || null}, ${last?.row.value ?? null}, ${chk.movePct}, ${notes}::text[], ${fails}::text[], ${status}, ${costRateId}, ${raw}::jsonb, ${who.name})
        RETURNING id`;
      await tx.editLog.create({ data: { tableName: 'rm_rate_quotes', recordId: q.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `${supplier} ${subjKey} ${chk.rate ?? '–'} Rs/kg (${date}) – ${status === 'AUTO' ? 'Auto – rule followed' : status === 'AUTO_NOT_LOWER' ? 'passed, not the lowest' : `PENDING for Puja: ${fails.join(' ')}`}`, userId: who.id || null, userName: who.name } });
      return q.id;
    });
    out.push({ line: i + 1, subject: subjKey, status, rate: chk.rate, id: res, fails, notes });
  }
  if (mailId) await prisma.$executeRaw`UPDATE rm_rate_enquiry_mails SET replied_at = COALESCE(replied_at, now()) WHERE id = ${mailId}`.catch(() => 0);
  return { enquiryId, supplier, results: out };
}

/** Puja's Approve / Reject of a PENDING quote (approval queue "rmquote"). Approve = new RM_RATE QUOTE row. */
export async function decideRmQuote(id: number, approve: boolean, remark: string, actor: AuthUser): Promise<string> {
  const [q] = await quotes({ ids: [id] });
  if (!q || q.status !== 'PENDING') throw new UserError('This steel offer is no longer pending.');
  if (!approve && !remark.trim()) throw new UserError('Give the reason for rejecting.');
  const by = /puja/i.test(actor.name) ? 'Puja' : actor.name;
  return prisma.$transaction(async (tx) => {
    let costRateId: number | null = null;
    if (approve) {
      if (q.rateNet === null) throw new UserError('The rate could not be read – reject it and enter the offer by hand.');
      const known = await tx.rmPurchaseItem.findUnique({ where: { sectionKey: q.subjectKey } });
      if (!known && !(INDEX_FAMILIES as readonly string[]).includes(q.subjectKey)) throw new UserError(`"${q.subjectLabel ?? q.subjectKey}" is not on the RM purchase list – add the item first, then approve.`);
      const row = await tx.costRate.create({
        data: { kind: 'RM_RATE', subject: q.subjectKey, value: q.rateNet, unit: 'Rs/kg', effectiveFrom: new Date(`${q.receivedOn}T00:00:00Z`), source: `Reply to CB-RATE-${q.enquiryId ?? '–'} – approved by ${by}${remark ? ` (${remark})` : ''}`.slice(0, 300), rateType: 'QUOTE', supplier: q.supplier.slice(0, 150), owner: OWNER, createdById: actor.id || null, createdByName: actor.name },
      });
      costRateId = row.id;
      await tx.editLog.create({ data: { tableName: 'cost_rates', recordId: row.id, fieldName: `RM_RATE ${q.subjectKey}`, oldValue: q.lastFirm !== null ? `${q.lastFirm} Rs/kg (last firm)` : 'NONE (New Record)', newValue: `${q.rateNet} Rs/kg from ${q.receivedOn} [QUOTE] ${q.supplier} – approved by ${by}: ${q.fails.join(' ')}`.slice(0, 4000), userId: actor.id || null, userName: actor.name } });
    }
    await tx.$executeRaw`UPDATE rm_rate_quotes SET status = ${approve ? 'APPROVED' : 'REJECTED'}, cost_rate_id = ${costRateId}, decided_by_name = ${actor.name}, decided_at = now(), decision_remark = ${remark || null} WHERE id = ${id}`;
    await tx.editLog.create({ data: { tableName: 'rm_rate_quotes', recordId: id, fieldName: 'status', oldValue: 'PENDING', newValue: `${approve ? 'APPROVED' : 'REJECTED'} by ${actor.name}${remark ? `: ${remark}` : ''}`, userId: actor.id || null, userName: actor.name } });
    return approve ? `Steel rate ${q.rateNet}/kg for ${q.subjectLabel ?? q.subjectKey} (${q.supplier}) is now in the Costing Master.` : 'Offer rejected – the rate is not used.';
  });
}

/** Approval-queue rows (source "rmquote"). */
export async function pendingQuotesForQueue() {
  return quotes({ status: ['PENDING'] });
}

// ------------------------------------------------------------------ no reply

export interface OverdueReply {
  mailId: number;
  enquiryId: number;
  supplier: string;
  days: number;
  sentOn: string;
}

/** Suppliers with no steel offer RM_REPLY_WAIT_DAYS after the enquiry went out (enquiry still open, not fixed). */
export async function overdueSteelReplies(): Promise<{ rows: OverdueReply[]; waitDays: number }> {
  const c = await ctx();
  const open = await enquiries('OPEN');
  const ms = await mails(open.map((e) => e.id));
  const replied = await prisma.$queryRaw<{ enquiry_id: number; supplier: string }[]>`SELECT DISTINCT enquiry_id, supplier FROM rm_rate_quotes WHERE enquiry_id IS NOT NULL`.catch(() => []);
  const got = new Set(replied.map((r) => `${r.enquiry_id}|${r.supplier}`));
  const closedByFix = await prisma.$queryRaw<{ row_key: string }[]>`
    SELECT row_key FROM (SELECT DISTINCT ON (row_key) row_key, status FROM fix_records WHERE list_key = 'rmreply' ORDER BY row_key, fixed_at DESC, id DESC) x WHERE status IN ('AUTO', 'APPROVED')`.catch(() => []);
  const fixed = new Set(closedByFix.map((r) => r.row_key));
  const rows = overdueReplies(
    ms.filter((m) => m.status === 'SENT' && m.sentAt).map((m) => ({ mailId: m.id, enquiryId: m.enquiryId, supplier: m.supplier, sentOn: m.sentAt!.slice(0, 10), replied: !!m.repliedAt || got.has(`${m.enquiryId}|${m.supplier}`) })),
    c.today,
    c.waitDays,
  ).filter((m) => !fixed.has(`${m.mailId}:${m.sentOn}`));
  return { rows: rows.map((r) => ({ mailId: r.mailId, enquiryId: r.enquiryId, supplier: r.supplier, days: r.days, sentOn: r.sentOn })), waitDays: c.waitDays };
}

export async function mailById(mailId: number) {
  const [m] = await prisma.$queryRaw<{ enquiry_id: number }[]>`SELECT enquiry_id FROM rm_rate_enquiry_mails WHERE id = ${mailId}`.catch(() => []);
  if (!m) return null;
  return (await mails([m.enquiry_id])).find((x) => x.id === mailId) ?? null;
}

// ------------------------------------------------------------------ screens

export interface RmItemStatus {
  sectionKey: string;
  basis: RmBasis | null;
  label: string;
  tone: 'green' | 'grey' | 'amber' | 'red';
  value: number | null;
  ageDays: number | null;
  from: 'SIZE' | 'FAMILY' | null;
  enquiry: string;
}

/** Costing Master Raw material: firm / provisional, age and enquiry status per purchase-list section and family. */
export async function rmMasterStatus(): Promise<{ items: RmItemStatus[]; maxDays: number }> {
  const c = await ctx();
  const items = await prisma.rmPurchaseItem.findMany({ select: { sectionKey: true, category: true } });
  const open = await enquiries('ALL');
  const ms = await mails(open.slice(0, 30).map((e) => e.id));
  const enqText = (family: string | null) => {
    if (!family) return '–';
    const e = open.find((x) => x.families.includes(family));
    if (!e) return 'No enquiry';
    const em = ms.filter((m) => m.enquiryId === e.id);
    const sent = em.filter((m) => m.status === 'SENT').length;
    const rep = em.filter((m) => m.repliedAt).length;
    const when = dmy(e.createdAt.slice(0, 10));
    if (e.status === 'CLOSED' || e.status === 'CANCELLED') return `Last enquiry CB-RATE-${e.id} ${when} closed`;
    if (e.status === 'DRAFT') return `CB-RATE-${e.id} draft ${when} – not sent`;
    if (e.status === 'QUEUED') return `CB-RATE-${e.id} waiting for n8n to send`;
    return `CB-RATE-${e.id} sent ${e.sentAt ? dmy(e.sentAt.slice(0, 10)) : when} – ${rep}/${sent || em.length} replied`;
  };
  const keys = [...items.map((i) => ({ key: i.sectionKey, fam: famOf(i.sectionKey) ?? (INDEX_FAMILIES as readonly string[]).find((f) => f === i.category) ?? null })), ...INDEX_FAMILIES.map((f) => ({ key: f as string, fam: f as string }))];
  return {
    maxDays: c.maxDays,
    items: keys.map(({ key, fam }) => {
      const b = baseRate(c.rates, key, c.today, { regulars: c.regulars, maxDays: c.maxDays });
      return b
        ? { sectionKey: key, basis: b.basis, label: b.label, tone: b.tone, value: b.value, ageDays: b.ageDays, from: b.from, enquiry: b.basis === 'FIRM' ? (fam ? enqText(fam).replace(/^No enquiry$/, '–') : '–') : enqText(fam) }
        : { sectionKey: key, basis: null, label: 'No rate', tone: 'red' as const, value: null, ageDays: null, from: null, enquiry: enqText(fam) };
    }),
  };
}

/** Purchase home panel: open enquiries + their mails, offers waiting for Puja, recent offers, overdue replies. */
export async function rmEnquiryPanel() {
  const c = await ctx();
  const open = await enquiries('OPEN');
  const [ms, pending, recent, overdue] = await Promise.all([mails(open.map((e) => e.id)), quotes({ status: ['PENDING'] }), quotes({ limit: 15 }), overdueSteelReplies()]);
  return { autoSend: c.autoSend, templateApproved: RM_ENQUIRY_TEMPLATE.approved, templateVersion: RM_ENQUIRY_TEMPLATE.version, regulars: c.regulars, waitDays: c.waitDays, enquiries: open, mails: ms, pending, recent, overdue: overdue.rows };
}

