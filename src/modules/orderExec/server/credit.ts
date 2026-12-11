import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { N8N_USER } from '@/lib/n8n';
import { normaliseClientName, orderClientLabel } from '@/lib/orders/clientRef';
import { CLIENT_LABEL_SQL } from '@/modules/orders/server/query';
import {
  actualPaymentDays,
  creditCheck,
  extensionLetterText,
  isCreditStage,
  isRating,
  ldExposure,
  parseDays,
  proposeCreditLimit,
  ratingFor,
  reminderStagesDue,
  reminderText,
  type CreditStage,
  type LdExposure,
  type Rating,
} from '@/lib/orderExec/ldCredit';
import { parseLd } from '@/lib/orderExec/contractReview';
import { numSetting, textSetting } from '@/lib/orderExec/settings';
import { execSettings, istToday, logEdit, num, openOrders, optDate, optNum, optText, partyKeyOf, txt, ymd } from './common';
import { orderForecasts } from './forecast';

const sql = Prisma.sql;

// ------------------------------------------------------------------ client credit
export interface ClientCreditRow {
  partyKey: string;
  partyName: string;
  billed: number;
  collected: number;
  outstanding: number;
  overdue: number;
  overdueOld: number;
  paymentDays: number | null;
  rating: Rating | null;
  ratingOverride: string | null;
  creditLimit: number | null;
  proposedLimit: number | null;
  overLimit: boolean;
  remarks: string | null;
}

interface InvRow {
  id: number;
  order_id: number;
  client: string | null;
  /** Display label (Laser: State – project ref · PO dt); `client` stays the raw name for party grouping. */
  client_label: string | null;
  po: string;
  invoice_no: string;
  invoice_date: Date;
  due_date: Date | null;
  credit_days: number | null;
  total: number;
  received: number;
}

async function invoiceRows(): Promise<InvRow[]> {
  return prisma.$queryRaw<InvRow[]>(sql`
    SELECT i.id, i.order_id, coalesce(nullif(o.client, ''), d.party_name) AS client, ${CLIENT_LABEL_SQL} AS client_label, o.po_number AS po, i.invoice_no, i.invoice_date, i.due_date, o.credit_days,
      i.total_amount::float AS total, coalesce((SELECT sum(c.amount) FROM collections c WHERE c.invoice_id = i.id), 0)::float AS received
    FROM invoices i JOIN orders o ON o.id = i.order_id JOIN "docket-party-name" d ON d.id = o.docket_id`);
}

const dueOf = (r: InvRow, defaultDays: number) => ymd(r.due_date) ?? new Date(r.invoice_date.getTime() + (r.credit_days ?? defaultDays) * 86_400_000).toISOString().slice(0, 10);

export async function clientCreditList(): Promise<ClientCreditRow[]> {
  const s = await execSettings();
  const today = istToday();
  const holdDays = numSetting(s, 'DISPATCH_DUES_HOLD_DAYS');
  const [invs, cols, masters] = await Promise.all([
    invoiceRows(),
    prisma.$queryRaw<{ client: string | null; invoice_date: Date; receipt_date: Date; amount: number }[]>(sql`
      SELECT coalesce(nullif(o.client, ''), d.party_name) AS client, i.invoice_date, c.receipt_date, c.amount::float AS amount
      FROM collections c JOIN invoices i ON i.id = c.invoice_id JOIN orders o ON o.id = i.order_id JOIN "docket-party-name" d ON d.id = o.docket_id`),
    prisma.clientCredit.findMany(),
  ]);
  const by = new Map<string, ClientCreditRow & { first: string | null }>();
  const get = (name: string | null) => {
    const key = partyKeyOf(name);
    const cur = by.get(key);
    if (cur) return cur;
    const row = { partyKey: key, partyName: normaliseClientName(name) ?? (name || '–'), billed: 0, collected: 0, outstanding: 0, overdue: 0, overdueOld: 0, paymentDays: null, rating: null, ratingOverride: null, creditLimit: null, proposedLimit: null, overLimit: false, remarks: null, first: null as string | null };
    by.set(key, row);
    return row;
  };
  for (const i of invs) {
    const r = get(i.client);
    const bal = Math.max(0, i.total - i.received);
    r.billed += i.total;
    r.collected += i.received;
    r.outstanding += bal;
    const due = dueOf(i, numSetting(s, 'RATING_A_MAX_DAYS'));
    const late = Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);
    if (bal > 0 && late > 0) r.overdue += bal;
    if (bal > 0 && late > holdDays) r.overdueOld += bal;
    const d = ymd(i.invoice_date)!;
    if (!r.first || d < r.first) r.first = d;
  }
  const pairs = new Map<string, { invoiceDate: string; receiptDate: string; amount: number }[]>();
  for (const c of cols) {
    const k = partyKeyOf(c.client);
    const list = pairs.get(k) ?? [];
    list.push({ invoiceDate: ymd(c.invoice_date)!, receiptDate: ymd(c.receipt_date)!, amount: c.amount });
    pairs.set(k, list);
  }
  const mBy = new Map(masters.map((m) => [m.partyKey, m]));
  for (const m of masters) if (!by.has(m.partyKey)) get(m.partyName);
  return [...by.values()]
    .map(({ first, ...r }) => {
      const m = mBy.get(r.partyKey);
      const days = actualPaymentDays(pairs.get(r.partyKey) ?? []);
      const months = first ? Math.max(1, Math.round((Date.parse(today) - Date.parse(first)) / (30 * 86_400_000))) : 0;
      const limit = num(m?.creditLimit);
      return {
        ...r,
        billed: Math.round(r.billed),
        collected: Math.round(r.collected),
        outstanding: Math.round(r.outstanding),
        overdue: Math.round(r.overdue),
        overdueOld: Math.round(r.overdueOld),
        paymentDays: days,
        rating: ratingFor(days, numSetting(s, 'RATING_A_MAX_DAYS'), numSetting(s, 'RATING_B_MAX_DAYS'), m?.ratingOverride),
        ratingOverride: m?.ratingOverride ?? null,
        creditLimit: limit,
        proposedLimit: proposeCreditLimit(r.billed, months, numSetting(s, 'CREDIT_LIMIT_PROPOSAL_MONTHS')),
        overLimit: limit !== null && r.outstanding > limit,
        remarks: m?.remarks ?? null,
      };
    })
    .sort((a, b) => b.outstanding - a.outstanding || a.partyName.localeCompare(b.partyName));
}

export async function saveClientCredit(input: Record<string, unknown>, user: AuthUser) {
  const partyName = txt(input.partyName);
  const partyKey = txt(input.partyKey) || partyKeyOf(partyName);
  if (!partyKey || !partyName) throw new UserError('Client missing.');
  const limit = optNum(input.creditLimit);
  if (limit !== null && limit < 0) throw new UserError('Credit limit cannot be negative.');
  const ro = txt(input.ratingOverride).toUpperCase() || null;
  if (ro !== null && !isRating(ro)) throw new UserError('Rating override must be A, B or C (or blank).');
  const before = await prisma.clientCredit.findUnique({ where: { partyKey } });
  const data = { partyName, creditLimit: limit, ratingOverride: ro, remarks: optText(input.remarks), updatedByName: user.name, updatedAt: new Date() };
  await prisma.clientCredit.upsert({ where: { partyKey }, create: { partyKey, ...data }, update: data });
  await logEdit(user, 'client_credit', 0, `${partyKey}.credit_limit`, num(before?.creditLimit), limit);
  await logEdit(user, 'client_credit', 0, `${partyKey}.rating_override`, before?.ratingOverride ?? null, ro);
}

/** Runs the credit check of a stage and records it (HOLD = open until Puja decides). */
export async function runCreditCheck(input: { stage: string; partyName?: string | null; orderId?: number | null; dispatchId?: number | null; amount?: number | null }, user: AuthUser) {
  if (!isCreditStage(input.stage)) throw new UserError('Stage must be OFFER, ACCEPTANCE or DISPATCH.');
  let name = input.partyName ?? null;
  let amount = input.amount ?? null;
  if (input.orderId) {
    const o = await prisma.order.findUnique({ where: { id: input.orderId }, include: { docket: { select: { partyName: true } } } });
    if (!o) throw new UserError('Order not found.');
    name = name ?? (o.client || o.docket.partyName);
    if (amount === null && input.stage === 'ACCEPTANCE') amount = num(o.basicValue) ?? num(o.contractValue) ?? 0;
  }
  if (input.dispatchId && amount === null) {
    const inv = await prisma.invoice.findFirst({ where: { dispatchId: input.dispatchId } });
    amount = num(inv?.totalAmount) ?? 0;
  }
  if (!name) throw new UserError('Client missing.');
  const s = await execSettings();
  const key = partyKeyOf(name);
  const row = (await clientCreditList()).find((r) => r.partyKey === key);
  const res = creditCheck({
    stage: input.stage as CreditStage,
    amount: amount ?? 0,
    outstanding: row?.outstanding ?? 0,
    overdueOld: row?.overdueOld ?? 0,
    holdDays: numSetting(s, 'DISPATCH_DUES_HOLD_DAYS'),
    creditLimit: row?.creditLimit ?? null,
    rating: row?.rating ?? null,
    backupApprover: textSetting(s, 'CREDIT_BACKUP_APPROVER'),
  });
  const c = await prisma.creditCheck.create({
    data: {
      stage: input.stage,
      partyKey: key,
      partyName: row?.partyName ?? name,
      orderId: input.orderId ?? null,
      dispatchId: input.dispatchId ?? null,
      amount: amount ?? null,
      outstanding: row?.outstanding ?? 0,
      overdueOld: row?.overdueOld ?? 0,
      creditLimit: row?.creditLimit ?? null,
      rating: row?.rating ?? null,
      result: res.result,
      reasons: res.reasons.join('\n') || null,
      status: res.result === 'HOLD' ? 'OPEN' : 'NA',
      createdByName: user.name,
    },
  });
  await logEdit(user, 'credit_checks', c.id, 'created', null, `${input.stage} ${res.result} ${res.reasons.join(' | ')}`);
  return { id: c.id, ...res };
}

export async function decideCreditCheck(id: number, approve: boolean, remark: string, user: AuthUser) {
  const c = await prisma.creditCheck.findUnique({ where: { id } });
  if (!c || c.status !== 'OPEN') throw new UserError('Only an open credit hold can be decided.');
  if (!remark.trim()) throw new UserError('Give a remark.');
  await prisma.creditCheck.update({ where: { id }, data: { status: approve ? 'APPROVED' : 'REJECTED', decidedByName: user.name, decidedAt: new Date(), remark: remark.trim() } });
  await logEdit(user, 'credit_checks', id, 'status', 'OPEN', approve ? 'APPROVED' : 'REJECTED');
}

/** Open dispatch credit hold of an order (blocks assigning the dispatch vehicle). */
export async function openDispatchHold(orderId: number) {
  return prisma.creditCheck.findFirst({ where: { orderId, stage: 'DISPATCH', status: 'OPEN' } });
}

export async function listCreditChecks(filter: { orderId?: number; open?: boolean } = {}) {
  const rows = await prisma.creditCheck.findMany({ where: { ...(filter.orderId ? { orderId: filter.orderId } : {}), ...(filter.open ? { status: 'OPEN' } : {}) }, orderBy: { id: 'desc' }, take: 200 });
  return rows.map((r) => ({
    id: r.id,
    stage: r.stage,
    partyName: r.partyName,
    orderId: r.orderId,
    amount: num(r.amount),
    outstanding: num(r.outstanding),
    overdueOld: num(r.overdueOld),
    creditLimit: num(r.creditLimit),
    rating: r.rating,
    result: r.result,
    reasons: r.reasons,
    status: r.status,
    decidedByName: r.decidedByName,
    remark: r.remark,
    createdAt: r.createdAt.toISOString(),
    createdByName: r.createdByName,
  }));
}

// ------------------------------------------------------------------ collection reminders
export interface ReminderRow {
  id: number;
  invoiceId: number;
  invoiceNo: string;
  orderId: number;
  poNumber: string;
  client: string;
  stage: string;
  dueOn: string;
  escalateTo: string | null;
  status: string;
  balance: number;
  draft: string;
  note: string | null;
}

/** Creates the reminder rows due today (idempotent: one per invoice and stage). */
export async function generateReminders(user: AuthUser | typeof N8N_USER = N8N_USER) {
  const s = await execSettings();
  const today = istToday();
  const days = parseDays(textSetting(s, 'REMINDER_DAYS'));
  let created = 0;
  for (const i of await invoiceRows()) {
    if (i.total - i.received <= 0.5) continue;
    const due = dueOf(i, numSetting(s, 'RATING_A_MAX_DAYS'));
    for (const st of reminderStagesDue(due, today, days, numSetting(s, 'ESCALATE_PUJA_DAYS'), numSetting(s, 'ESCALATE_MGMT_DAYS'))) {
      const r = await prisma.collectionReminder.upsert({
        where: { invoiceId_stage: { invoiceId: i.id, stage: st.stage } },
        create: { invoiceId: i.id, stage: st.stage, dueOn: new Date(`${st.dueOn}T00:00:00Z`), escalateTo: st.escalateTo, createdByName: user.name },
        update: {},
      });
      if (r.createdAt.getTime() > Date.now() - 5000) created++;
    }
  }
  if (created) await logEdit(user as AuthUser, 'collection_reminders', 0, 'generated', null, `${created} reminder(s) on ${today}`);
  return { created };
}

export async function listReminders(filter: { orderId?: number; open?: boolean } = {}): Promise<ReminderRow[]> {
  const invs = await invoiceRows();
  const iBy = new Map(invs.filter((i) => !filter.orderId || i.order_id === filter.orderId).map((i) => [i.id, i]));
  const rows = await prisma.collectionReminder.findMany({ where: { invoiceId: { in: [...iBy.keys()] }, ...(filter.open ? { status: 'DRAFT' } : {}) }, orderBy: [{ dueOn: 'desc' }] });
  return rows.map((r) => {
    const i = iBy.get(r.invoiceId)!;
    const balance = Math.round(i.total - i.received);
    const dueOn = ymd(r.dueOn)!;
    return {
      id: r.id,
      invoiceId: r.invoiceId,
      invoiceNo: i.invoice_no,
      orderId: i.order_id,
      poNumber: i.po,
      client: i.client_label ?? normaliseClientName(i.client) ?? '–',
      stage: r.stage,
      dueOn,
      escalateTo: r.escalateTo,
      status: balance <= 0 ? 'PAID' : r.status,
      balance,
      draft: reminderText({ client: i.client_label ?? i.client ?? '', invoiceNo: i.invoice_no, invoiceDate: ymd(i.invoice_date)!, amount: balance, dueOn, daysPastDue: Number(r.stage.match(/-?\d+/)?.[0] ?? 0), poNumber: i.po }),
      note: r.note,
    };
  });
}

export async function markReminder(id: number, note: string, user: AuthUser) {
  const r = await prisma.collectionReminder.findUnique({ where: { id } });
  if (!r) throw new UserError('Reminder not found.');
  await prisma.collectionReminder.update({ where: { id }, data: { status: 'DONE', note: optText(note), doneByName: user.name, doneAt: new Date() } });
  await logEdit(user, 'collection_reminders', id, 'status', r.status, 'DONE');
}

// ------------------------------------------------------------------ LD exposure
export interface OrderLdView {
  orderId: number;
  poNumber: string;
  client: string | null;
  dueDate: string | null;
  forecastDate: string | null;
  contractValue: number | null;
  undeliveredValue: number | null;
  ratePctWeek: number | null;
  maxPct: number | null;
  basis: string;
  clause: string | null;
  usedDefault: boolean;
  exposure: LdExposure;
  ldDeducted: number;
  clientDays: number;
  delayedNotifiedAt: string | null;
  events: { id: number; kind: string; date: string; reason: string | null; clientCaused: boolean; days: number | null; evidence: string | null; amount: number | null; letterText: string | null; createdByName: string | null }[];
}

async function ldFor(orderIds: number[], fcs: Map<number, { forecast: string }>): Promise<OrderLdView[]> {
  const s = await execSettings();
  const [orders, setups, events, disp] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: orderIds } }, include: { docket: { select: { partyName: true } } } }),
    prisma.orderSetup.findMany({ where: { orderId: { in: orderIds } } }),
    prisma.ldEvent.findMany({ where: { orderId: { in: orderIds }, deletedAt: null }, orderBy: { eventDate: 'asc' } }),
    prisma.$queryRaw<{ order_id: number; disp: number | null; bom: number | null }[]>(sql`
      SELECT o.id AS order_id, (SELECT sum(d.wt_kg) FROM dispatches d WHERE d.order_id = o.id)::float AS disp,
        (SELECT sum(p.total_wt_kg) FROM bom_pieces p WHERE p.order_id = o.id AND NOT p.scope_removed AND NOT p.client_supply)::float AS bom
      FROM orders o WHERE o.id IN (${orderIds.length ? Prisma.join(orderIds) : sql`NULL`})`),
  ]);
  const sBy = new Map(setups.map((x) => [x.orderId, x]));
  const dBy = new Map(disp.map((x) => [x.order_id, x]));
  return orders.map((o) => {
    const st = sBy.get(o.id);
    const parsed = parseLd(st?.ldClause ?? o.ldPenalty);
    let rate = num(st?.ldRatePctWeek) ?? parsed.ratePctWeek;
    let max = num(st?.ldMaxPct) ?? parsed.maxPct;
    const hasClause = !!(st?.ldClause ?? o.ldPenalty);
    const usedDefault = hasClause && (rate === null || max === null);
    if (hasClause && rate === null) rate = numSetting(s, 'LD_DEFAULT_RATE_PCT_WEEK');
    if (hasClause && max === null) max = numSetting(s, 'LD_DEFAULT_MAX_PCT');
    const basis = (st?.ldBasis as 'UNDELIVERED' | 'CONTRACT' | null) ?? parsed.basis;
    const value = num(o.basicValue) ?? num(o.contractValue);
    const d = dBy.get(o.id);
    const undelivered = value !== null && d?.bom ? Math.max(0, value * (1 - Math.min(1, (d.disp ?? 0) / d.bom))) : value;
    const ev = events.filter((e) => e.orderId === o.id);
    const clientDays = ev.filter((e) => e.kind === 'DELAY' && e.clientCaused).reduce((a, e) => a + (e.days ?? 0), 0);
    const due = ymd(st?.contractDate) ?? ymd(o.deliveryDue);
    const forecast = fcs.get(o.id)?.forecast ?? null;
    const exposure = ldExposure({ dueDate: due, forecastDate: forecast, contractValue: value, undeliveredValue: undelivered, ratePctWeek: hasClause ? rate : 0, maxPct: max, basis, clientDays, delayedDays: numSetting(s, 'DELAYED_DAYS') });
    return {
      orderId: o.id,
      poNumber: o.poNumber,
      client: orderClientLabel(o),
      dueDate: due,
      forecastDate: forecast,
      contractValue: value,
      undeliveredValue: undelivered === null ? null : Math.round(undelivered),
      ratePctWeek: hasClause ? rate : 0,
      maxPct: max,
      basis,
      clause: st?.ldClause ?? o.ldPenalty,
      usedDefault,
      exposure,
      ldDeducted: ev.filter((e) => e.kind === 'DEDUCTION').reduce((a, e) => a + (num(e.amount) ?? 0), 0),
      clientDays,
      delayedNotifiedAt: st?.delayedNotifiedAt?.toISOString() ?? null,
      events: ev.map((e) => ({ id: e.id, kind: e.kind, date: ymd(e.eventDate)!, reason: e.reason, clientCaused: e.clientCaused, days: e.days, evidence: e.evidence, amount: num(e.amount), letterText: e.letterText, createdByName: e.createdByName })),
    };
  });
}

export async function orderLd(orderId: number): Promise<OrderLdView> {
  const fcs = await orderForecasts();
  const [v] = await ldFor([orderId], fcs);
  if (!v) throw new UserError('Order not found.');
  return v;
}

/** All open orders: LD exposure, DELAYED list (management). */
export async function ldList(): Promise<OrderLdView[]> {
  const [orders, fcs] = await Promise.all([openOrders(), orderForecasts()]);
  const rows = await ldFor(orders.map((o) => o.id), fcs);
  const rank = { DELAYED: 0, AT_RISK: 1, NO_DATE: 2, ON_TIME: 3 } as const;
  return rows.sort((a, b) => rank[a.exposure.status] - rank[b.exposure.status] || b.exposure.delayDays - a.exposure.delayDays);
}

/** Records that management was notified of a DELAYED order (once; logged). */
export async function markDelayedNotified(orderId: number, user: AuthUser) {
  await prisma.orderSetup.upsert({ where: { orderId }, create: { orderId, delayedNotifiedAt: new Date() }, update: { delayedNotifiedAt: new Date() } });
  await logEdit(user, 'order_setup', orderId, 'delayed_notified_at', null, new Date().toISOString());
}

/** Delay reason (client-caused evidence), LD deducted, or extension letter. */
export async function addLdEvent(orderId: number, input: Record<string, unknown>, user: AuthUser) {
  const kind = txt(input.kind).toUpperCase();
  if (!['DELAY', 'DEDUCTION', 'EXTENSION_LETTER'].includes(kind)) throw new UserError('Kind must be DELAY, DEDUCTION or EXTENSION_LETTER.');
  const date = optDate(input.date) ?? new Date(`${istToday()}T00:00:00Z`);
  let letterText: string | null = null;
  if (kind === 'DELAY' && !txt(input.reason)) throw new UserError('Give the delay reason.');
  if (kind === 'DEDUCTION' && !(optNum(input.amount)! > 0)) throw new UserError('Give the LD amount deducted.');
  if (kind === 'EXTENSION_LETTER') {
    const v = await orderLd(orderId);
    const o = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const proposed = txt(input.proposedDate) || v.forecastDate;
    if (!proposed) throw new UserError('Give the proposed completion date (no forecast).');
    letterText = extensionLetterText({
      poNumber: o.poNumber,
      poDate: ymd(o.poDate),
      client: v.client ?? '',
      dueDate: v.dueDate,
      proposedDate: proposed,
      reasons: v.events.filter((e) => e.kind === 'DELAY').map((e) => ({ date: e.date, reason: e.reason ?? '', clientCaused: e.clientCaused, days: e.days, evidence: e.evidence })),
    });
  }
  const e = await prisma.ldEvent.create({
    data: { orderId, kind, eventDate: date, reason: optText(input.reason), clientCaused: input.clientCaused === true, days: optNum(input.days), evidence: optText(input.evidence), amount: optNum(input.amount), letterText, createdByName: user.name },
  });
  await logEdit(user, 'ld_events', e.id, 'created', null, `${kind} ${txt(input.reason) || txt(input.amount) || ''}`);
  return e.id;
}

export async function deleteLdEvent(id: number, user: AuthUser) {
  await prisma.ldEvent.update({ where: { id }, data: { deletedAt: new Date() } });
  await logEdit(user, 'ld_events', id, 'deleted_at', null, new Date().toISOString());
}
