import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { archiveFile, cleanFileName } from '@/lib/s3';
import { normRef } from '@/lib/finance/profit';
import { daysBetween } from '@/lib/accounts/dates';
import { sameParty } from '@/lib/accounts/gstChecks';
import { advanceBalance, intimationText, isStatementAccount, msmeCovered, msmeStatus, shortPaySplit, SHORT_STATUS_LABEL, stockStatementDues } from '@/lib/accounts/payablesDetail';
import { recipientList } from '@/lib/scheduler/delivery';
import { getPayablesSummary, getReceivablesSummary } from '@/modules/finance/server/outstanding';
import { accSettings, asDate, dec, Form, logCreate, logEdit, orderIdFromPo, orderLabels, sNum, today, ymd } from './common';

// Receivables / payables detail and bank due items (Puja 01-12-2026, mail E). Tally is the book of record:
// figures come from T10 / T11 / T09 / T04; the app stores only the accountant's split, holds, intimations,
// advances, MSME list and bank submissions (each change in edit_logs).

const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- receivables: short-payment split
export async function shortPayView() {
  const s = await accSettings();
  const tol = sNum(s, 'SHORT_PAY_TOL_RS', 10) ?? 10;
  const latest = await prisma.tlReceivable.aggregate({ _max: { asOnDate: true } });
  const asOn = latest._max.asOnDate;
  const [t10, receipts, notes, splits, rec] = await Promise.all([
    asOn ? prisma.tlReceivable.findMany({ where: { asOnDate: asOn } }) : Promise.resolve([]),
    prisma.tlReceipt.findMany({ where: { billRef: { not: null } }, select: { billRef: true, partyName: true, amount: true, tdsAmount: true, retentionAmount: true } }),
    prisma.tlDrCrNotes.findMany({ where: { againstRef: { not: null } }, select: { againstRef: true, noteType: true, amount: true, partyName: true } }),
    prisma.accReceiptSplit.findMany({ where: { deletedAt: null } }),
    getReceivablesSummary(),
  ]);
  const rk = (p: string | null, b: string | null) => `${String(p ?? '').toUpperCase().trim()}|${normRef(b)}`;
  const recBy = new Map<string, { received: number; tds: number; retention: number }>();
  for (const r of receipts) {
    const k = normRef(r.billRef);
    const x = recBy.get(k) ?? { received: 0, tds: 0, retention: 0 };
    x.received += dec(r.amount) ?? 0;
    x.tds += dec(r.tdsAmount) ?? 0;
    x.retention += dec(r.retentionAmount) ?? 0;
    recBy.set(k, x);
  }
  const dnBy = new Map<string, number>();
  for (const n of notes) if (/credit|debit/i.test(String(n.noteType ?? 'credit'))) dnBy.set(normRef(n.againstRef), (dnBy.get(normRef(n.againstRef)) ?? 0) + Math.abs(dec(n.amount) ?? 0));
  const splitBy = new Map(splits.map((x) => [rk(x.partyName, x.billRef), x]));
  const orderOf = new Map(rec.rows.map((r) => [rk(r.party, r.billRef), r]));
  const keys = new Set<string>();
  const rows = [] as {
    key: string; party: string; billRef: string; billDate: string | null; dueDate: string | null; orderId: number | null; po: string | null;
    billAmount: number; received: number; pending: number; saved: boolean; suggested: { tds: number; retention: number; debitNote: number };
    split: { tds: number | null; gstTds: number | null; retention: number | null; ld: number | null; debitNote: number | null; other: number | null; otherNote: string | null; remarks: string | null };
    result: ReturnType<typeof shortPaySplit>; label: string;
  }[];
  for (const r of t10) {
    const bill = Math.abs(dec(r.billAmount) ?? 0);
    const pending = Math.abs(dec(r.pendingAmount) ?? 0);
    const received = r2(bill - pending);
    const k = rk(r.partyName, r.billRef);
    const sp = splitBy.get(k);
    if (!sp && (received <= tol || pending <= tol)) continue; // untouched bills / fully paid bills are not short payments
    keys.add(k);
    const sug = recBy.get(normRef(r.billRef));
    const suggested = { tds: r2(sug?.tds ?? 0), retention: r2(dec(r.retentionAmount) ?? sug?.retention ?? 0), debitNote: r2(dnBy.get(normRef(r.billRef)) ?? 0) };
    const split = sp
      ? { tds: dec(sp.tds), gstTds: dec(sp.gstTds), retention: dec(sp.retention), ld: dec(sp.ld), debitNote: dec(sp.debitNote), other: dec(sp.other), otherNote: sp.otherNote, remarks: sp.remarks }
      : { tds: suggested.tds || null, gstTds: null, retention: suggested.retention || null, ld: null, debitNote: suggested.debitNote || null, other: null, otherNote: null, remarks: null };
    const result = shortPaySplit({ billAmount: bill, received, ...split }, tol);
    const o = orderOf.get(k);
    rows.push({ key: k, party: r.partyName, billRef: r.billRef, billDate: ymd(r.billDate), dueDate: o?.dueDate ?? ymd(r.dueDate), orderId: o?.orderId ?? null, po: o?.poNumber ?? null, billAmount: bill, received, pending, saved: !!sp, suggested, split, result, label: SHORT_STATUS_LABEL[result.status] });
  }
  // Saved splits of bills no longer in the T10 snapshot (fully settled since) stay visible.
  for (const sp of splits) {
    const k = rk(sp.partyName, sp.billRef);
    if (keys.has(k)) continue;
    const split = { tds: dec(sp.tds), gstTds: dec(sp.gstTds), retention: dec(sp.retention), ld: dec(sp.ld), debitNote: dec(sp.debitNote), other: dec(sp.other), otherNote: sp.otherNote, remarks: sp.remarks };
    const result = shortPaySplit({ billAmount: sp.billAmount.toNumber(), received: sp.received.toNumber(), ...split }, tol);
    rows.push({ key: k, party: sp.partyName, billRef: sp.billRef, billDate: null, dueDate: null, orderId: sp.orderId, po: null, billAmount: sp.billAmount.toNumber(), received: sp.received.toNumber(), pending: r2(sp.billAmount.toNumber() - sp.received.toNumber()), saved: true, suggested: { tds: 0, retention: 0, debitNote: 0 }, split, result, label: SHORT_STATUS_LABEL[result.status] });
  }
  rows.sort((a, b) => Number(b.result.status === 'UNEXPLAINED') - Number(a.result.status === 'UNEXPLAINED') || b.result.unexplained - a.result.unexplained);
  // Collection follow-up 7 days before the due date (the -7 stage of the collection reminders).
  const t = today();
  const dueSoon = rec.rows.filter((r) => r.dueDate && r.dueDate >= t && daysBetween(t, r.dueDate) <= 7).map((r) => ({ party: r.party, billRef: r.billRef, dueDate: r.dueDate!, amount: r.amount, po: r.poNumber, daysLeft: daysBetween(t, r.dueDate!) }));
  const totals = { unexplained: r2(rows.filter((r) => r.result.status === 'UNEXPLAINED').reduce((a, r) => a + r.result.unexplained, 0)), byPart: {} as Record<string, number> };
  for (const r of rows) for (const p of r.result.parts) totals.byPart[p.label] = r2((totals.byPart[p.label] ?? 0) + p.amount);
  return { loaded: !!asOn, asOn: ymd(asOn ?? null), tol, rows, dueSoon, totals };
}

export async function saveSplit(f: Form, user: AuthUser) {
  const partyName = f.req('party', 'Party', 200);
  const billRef = f.req('billRef', 'Bill', 120);
  const data = {
    billAmount: f.reqNum('billAmount', 'Bill amount'),
    received: f.num('received', 'Received') ?? 0,
    tds: f.num('tds', 'TDS'),
    gstTds: f.num('gstTds', 'GST-TDS'),
    retention: f.num('retention', 'Retention'),
    ld: f.num('ld', 'LD'),
    debitNote: f.num('debitNote', 'Debit notes'),
    other: f.num('other', 'Other'),
    otherNote: f.str('otherNote', 200),
    remarks: f.str('remarks', 500),
    orderId: f.str('po') ? await orderIdFromPo(f.str('po')) : f.int('orderId'),
  };
  if (data.other && !data.otherNote) throw new UserError('Say what "Other" is.');
  const key = { partyName_billRef: { partyName, billRef } };
  const old = await prisma.accReceiptSplit.findUnique({ where: key });
  const r = await prisma.accReceiptSplit.upsert({ where: key, create: { partyName, billRef, ...data, createdByName: user.name }, update: { ...data, deletedAt: null, updatedAt: new Date() } });
  await logEdit('acc_receipt_splits', r.id, 'ALL_FIELDS', old ?? 'NONE (New Record)', data, user);
}

// ---------------------------------------------------------------- payables: MSME, holds, intimations, advances
export async function payablesDetailView() {
  const t = today();
  const s = await accSettings();
  const payDays = sNum(s, 'MSME_PAY_DAYS', 45) ?? 45;
  const amberDay = sNum(s, 'MSME_AMBER_FROM_DAY', 40) ?? 40;
  const [pay, msme, holds, intim, adv] = await Promise.all([
    getPayablesSummary(t),
    prisma.accMsmeVendor.findMany({ where: { deletedAt: null }, orderBy: { partyName: 'asc' } }),
    prisma.accBillHold.findMany({ orderBy: { heldAt: 'desc' }, take: 200 }),
    prisma.accPaymentIntimation.findMany({ orderBy: { id: 'desc' }, take: 50 }),
    prisma.accVendorAdvance.findMany({ where: { deletedAt: null }, orderBy: { paidOn: 'desc' } }),
  ]);
  const vendorOf = (party: string) => msme.find((m) => sameParty(m.partyName, party));
  const openHold = new Map<string, (typeof holds)[number]>();
  for (const h of holds) if (!h.releasedAt) openHold.set(`${h.partyName.toUpperCase()}|${normRef(h.billRef)}`, h);
  const msmeRows = pay.rows
    .map((r) => {
      const v = vendorOf(r.party);
      if (!v || !msmeCovered(v.category) || !r.billDate) return null;
      const st = msmeStatus(r.billDate, t, Math.min(payDays, v.payDays ?? payDays), amberDay);
      const hold = openHold.get(`${r.party.toUpperCase()}|${normRef(r.billRef)}`);
      return { party: r.party, billRef: r.billRef, billDate: r.billDate, amount: r.amount, udyam: v.udyamNo, category: v.category, ...st, hold: hold?.reason ?? null };
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => a.daysLeft - b.daysLeft);
  const labels = await orderLabels(adv.map((a) => a.orderId));
  return {
    loaded: pay.loaded,
    note: pay.note,
    payDays,
    amberDay,
    msmeVendors: msme.map((m) => ({ id: m.id, party: m.partyName, udyam: m.udyamNo, category: m.category, payDays: m.payDays, remarks: m.remarks })),
    msmeRows,
    payableBills: pay.rows.slice(0, 400).map((r) => ({ party: r.party, billRef: r.billRef, billDate: r.billDate, dueDate: r.dueDate, amount: r.amount, held: !!openHold.get(`${r.party.toUpperCase()}|${normRef(r.billRef)}`) })),
    holds: holds.map((h) => ({ id: h.id, party: h.partyName, billRef: h.billRef, amount: dec(h.amount), reason: h.reason, by: h.heldByName, at: h.heldAt.toISOString().slice(0, 10), releasedAt: h.releasedAt?.toISOString().slice(0, 10) ?? null, releasedBy: h.releasedByName, releaseNote: h.releaseNote })),
    intimations: intim.map((i) => ({ id: i.id, party: i.partyName, amount: i.amount.toNumber(), paidOn: ymd(i.paidOn)!, payRef: i.payRef, bills: i.bills, message: i.message, toMail: i.toMail, toWhatsapp: i.toWhatsapp, status: i.status, result: i.result })),
    advances: adv.map((a) => ({ id: a.id, party: a.partyName, po: a.orderId ? (labels.get(a.orderId)?.po ?? null) : null, poRef: a.poRef, purpose: a.purpose, amount: a.amount.toNumber(), paidOn: ymd(a.paidOn)!, adjusted: a.adjustedAmount.toNumber(), adjustedOn: ymd(a.adjustedOn), adjustRef: a.adjustRef, remarks: a.remarks, ...advanceBalance({ amount: a.amount.toNumber(), adjusted: a.adjustedAmount.toNumber() }), days: daysBetween(ymd(a.paidOn)!, t) })),
    atJobWorkers: await materialAtJobWorkers(),
  };
}

/** Open bills on hold (party + normalised bill ref) – for the payment plan. */
export async function openHolds(): Promise<Map<string, string>> {
  const hs = await prisma.accBillHold.findMany({ where: { releasedAt: null } });
  return new Map(hs.map((h) => [`${h.partyName.toUpperCase()}|${normRef(h.billRef)}`, h.reason]));
}

export async function saveMsmeVendor(f: Form, user: AuthUser) {
  const id = f.int('id');
  const data = { partyName: f.req('party', 'Vendor (as in Tally)', 200), udyamNo: f.str('udyam', 40), category: f.oneOf('category', ['MICRO', 'SMALL', 'MEDIUM'] as const, 'MICRO'), payDays: f.int('payDays', 'Agreed days'), remarks: f.str('remarks', 300) };
  if (data.payDays !== null && (data.payDays < 0 || data.payDays > 45)) throw new UserError('Agreed days must be 0–45 (the law caps it at 45).');
  if (id) {
    const old = await prisma.accMsmeVendor.findUnique({ where: { id } });
    await prisma.accMsmeVendor.update({ where: { id }, data });
    await logEdit('acc_msme_vendors', id, 'ALL_FIELDS', old, data, user);
  } else {
    const r = await prisma.accMsmeVendor.upsert({ where: { partyName: data.partyName }, create: { ...data, createdByName: user.name }, update: { ...data, deletedAt: null } });
    await logCreate('acc_msme_vendors', r.id, data, user);
  }
}
export async function deleteMsmeVendor(f: Form, user: AuthUser) {
  const id = f.id('id');
  const now = new Date();
  await prisma.accMsmeVendor.update({ where: { id }, data: { deletedAt: now } });
  await logEdit('acc_msme_vendors', id, 'deleted_at', null, now.toISOString(), user);
}

export async function holdBill(f: Form, user: AuthUser) {
  const data = { partyName: f.req('party', 'Party', 200), billRef: f.req('billRef', 'Bill', 120), amount: f.num('amount', 'Amount'), reason: f.req('reason', 'Reason', 500), heldByName: user.name };
  const open = await prisma.accBillHold.findFirst({ where: { partyName: data.partyName, billRef: data.billRef, releasedAt: null } });
  if (open) throw new UserError('This bill is already on hold.');
  const r = await prisma.accBillHold.create({ data });
  await logCreate('acc_bill_holds', r.id, data, user);
}
export async function releaseHold(f: Form, user: AuthUser) {
  const id = f.id('id');
  const note = f.req('note', 'Release note', 500);
  const h = await prisma.accBillHold.findUnique({ where: { id } });
  if (!h || h.releasedAt) throw new UserError('Hold not found or already released.');
  await prisma.accBillHold.update({ where: { id }, data: { releasedAt: new Date(), releasedByName: user.name, releaseNote: note } });
  await logEdit('acc_bill_holds', id, 'released_at', null, { note }, user);
}

export async function createIntimation(f: Form, user: AuthUser) {
  const party = f.req('party', 'Vendor', 200);
  const amount = f.reqNum('amount', 'Amount');
  const paidOn = f.req('paidOn', 'Paid on', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) throw new UserError('Paid on must be a date.');
  const payRef = f.str('payRef', 60);
  if (payRef && /^\d{9,18}$/.test(payRef.replace(/\s/g, '')) && !/^(UTR|CHQ|NEFT|RTGS|IMPS)/i.test(payRef)) throw new UserError('Payment ref. looks like an account no. – give the UTR / cheque no. only (prefix UTR / CHQ).');
  const bills = (f.str('bills', 400) ?? '').split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
  const toMail = recipientList(f.str('toMail', 300)).join(', ') || null;
  const toWhatsapp = recipientList(f.str('toWhatsapp', 200)).join(', ') || null;
  const data = { partyName: party, amount, paidOn: asDate(paidOn)!, payRef, bills: bills.join(', ') || null, message: intimationText({ party, amount, paidOn, payRef, bills }), toMail, toWhatsapp, planLineId: f.int('planLineId'), createdByName: user.name };
  const r = await prisma.accPaymentIntimation.create({ data });
  await logCreate('acc_payment_intimations', r.id, { ...data, paidOn }, user);
}

/** Send an intimation. Behind acc_settings PAYMENT_INTIMATION_AUTO_SEND (default 0 = logged "would send"). */
export async function sendIntimation(f: Form, user: AuthUser) {
  const id = f.id('id');
  const i = await prisma.accPaymentIntimation.findUnique({ where: { id } });
  if (!i) throw new UserError('Intimation not found.');
  if (i.status === 'SENT') throw new UserError('Already sent.');
  if (!i.toMail && !i.toWhatsapp) throw new UserError('Give the vendor mail or WhatsApp number first.');
  const s = await accSettings();
  const on = (sNum(s, 'PAYMENT_INTIMATION_AUTO_SEND', 0) ?? 0) === 1;
  let status = 'WOULD_SEND';
  let result = 'auto-send OFF (Accounts settings PAYMENT_INTIMATION_AUTO_SEND) – not sent';
  if (on) {
    const { appSenders } = await import('@/modules/scheduler/server/deliver');
    const out: string[] = [];
    let ok = true;
    if (i.toMail) {
      const m = await appSenders.mail(recipientList(i.toMail), `Payment intimation – Rs ${Math.round(i.amount.toNumber()).toLocaleString('en-IN')}`, i.message);
      ok &&= m.ok;
      out.push(m.ok ? 'mailed' : `mail failed: ${m.error ?? ''}`);
    }
    if (i.toWhatsapp) {
      const w = await appSenders.whatsapp(recipientList(i.toWhatsapp), i.message);
      ok &&= w.ok;
      out.push(w.ok ? 'WhatsApp sent' : `WhatsApp failed: ${w.error ?? ''}`);
    }
    status = ok ? 'SENT' : 'FAILED';
    result = out.join('; ');
  }
  await prisma.accPaymentIntimation.update({ where: { id }, data: { status, result, sentAt: status === 'SENT' ? new Date() : null } });
  await logEdit('acc_payment_intimations', id, 'status', i.status, `${status} – ${result}`, user);
}

export async function saveAdvance(f: Form, user: AuthUser) {
  const data = { partyName: f.req('party', 'Vendor', 200), orderId: f.str('po') ? await orderIdFromPo(f.str('po')) : null, poRef: f.str('poRef', 80), purpose: f.str('purpose', 200), amount: f.reqNum('amount', 'Amount'), paidOn: f.reqDate('paidOn', 'Paid on'), remarks: f.str('remarks', 300), createdByName: user.name };
  if (data.amount <= 0) throw new UserError('Amount must be above 0.');
  const r = await prisma.accVendorAdvance.create({ data });
  await logCreate('acc_vendor_advances', r.id, { ...data, paidOn: ymd(data.paidOn) }, user);
}
export async function adjustAdvance(f: Form, user: AuthUser) {
  const id = f.id('id');
  const add = f.reqNum('adjust', 'Adjusted amount');
  const a = await prisma.accVendorAdvance.findUnique({ where: { id } });
  if (!a || a.deletedAt) throw new UserError('Advance not found.');
  const next = r2(a.adjustedAmount.toNumber() + add);
  if (next > a.amount.toNumber() + 0.5) throw new UserError(`Adjusting more than the advance (balance Rs ${r2(a.amount.toNumber() - a.adjustedAmount.toNumber())}).`);
  const data = { adjustedAmount: next, adjustedOn: f.date('adjustedOn') ?? asDate(today())!, adjustRef: f.req('adjustRef', 'Against bill', 120) };
  await prisma.accVendorAdvance.update({ where: { id }, data });
  await logEdit('acc_vendor_advances', id, 'adjusted_amount', a.adjustedAmount.toNumber(), { ...data, adjustedOn: ymd(data.adjustedOn) }, user);
}

/** Material lying at job workers: galvanising lots (black kg sent − returned) and outside job-work challans (pcs). */
export async function materialAtJobWorkers() {
  const [outs, links, oc] = await Promise.all([
    prisma.galvChallan.findMany({ where: { direction: 'OUT' }, select: { id: true, challanNo: true, challanDate: true, jobWorker: true, vendorId: true, blackWtKg: true, order: { select: { poNumber: true } } } }),
    prisma.galvLotLink.groupBy({ by: ['outChallanId'], _sum: { blackKg: true } }),
    prisma.outsideChallan.findMany({ where: { kind: 'JOB_WORK' }, select: { id: true, challanNo: true, direction: true, partyName: true, challanDate: true, lines: { select: { cardId: true, qty: true, weightKg: true } } } }),
  ]);
  const back = new Map(links.map((l) => [l.outChallanId, l._sum.blackKg?.toNumber() ?? 0]));
  const galv = outs
    .map((o) => ({ kind: 'GALV' as const, party: o.jobWorker ?? `vendor #${o.vendorId ?? '?'}`, ref: o.challanNo, po: o.order.poNumber, date: ymd(o.challanDate)!, sent: dec(o.blackWtKg) ?? 0, back: back.get(o.id) ?? 0, unit: 'kg' }))
    .map((x) => ({ ...x, balance: r2(x.sent - x.back) }))
    .filter((x) => x.balance > 0.5);
  // outside job work: per card, OUT qty − IN qty
  const byCard = new Map<number, { party: string; ref: string; date: string; sent: number; back: number; kg: number }>();
  for (const c of oc)
    for (const l of c.lines) {
      if (!l.cardId) continue;
      const x = byCard.get(l.cardId) ?? { party: c.partyName, ref: c.challanNo, date: ymd(c.challanDate)!, sent: 0, back: 0, kg: 0 };
      if (c.direction === 'OUT') {
        x.sent += l.qty;
        x.kg += dec(l.weightKg) ?? 0;
        if (ymd(c.challanDate)! < x.date) x.date = ymd(c.challanDate)!;
      } else x.back += l.qty;
      byCard.set(l.cardId, x);
    }
  const jw = [...byCard.values()].map((x) => ({ kind: 'JOBWORK' as const, party: x.party, ref: x.ref, po: null as string | null, date: x.date, sent: x.sent, back: x.back, unit: 'pcs', balance: x.sent - x.back, kg: r2(x.kg) })).filter((x) => x.balance > 0);
  return [...galv.map((g) => ({ ...g, kg: g.balance })), ...jw].sort((a, b) => a.date.localeCompare(b.date));
}

// ---------------------------------------------------------------- banking: stock statement, limit renewal
export async function bankDuesView() {
  const t = today();
  const s = await accSettings();
  const day = sNum(s, 'STOCK_STATEMENT_DAY', 10) ?? 10;
  const renewDays = sNum(s, 'LIMIT_RENEWAL_ALERT_DAYS', 60) ?? 60;
  const [accts, subs] = await Promise.all([prisma.accBankAccount.findMany({ where: { deletedAt: null, active: true }, orderBy: { name: 'asc' } }), prisma.accBankSubmission.findMany({ orderBy: { dueDate: 'desc' }, take: 300 })]);
  const done = new Map(subs.map((x) => [`${x.bankAccountId}|${x.kind}|${x.period}`, x]));
  const items: { bankAccountId: number; account: string; bank: string; kind: 'STOCK_STATEMENT' | 'LIMIT_RENEWAL'; period: string; dueDate: string; submittedOn: string | null; fileKey: string | null; overdue: boolean; daysLeft: number }[] = [];
  for (const a of accts) {
    if (isStatementAccount(a.kind))
      for (const d of stockStatementDues(t, day)) {
        const x = done.get(`${a.id}|STOCK_STATEMENT|${d.period}`);
        items.push({ bankAccountId: a.id, account: a.name, bank: a.bank, kind: 'STOCK_STATEMENT', period: d.period, dueDate: d.dueDate, submittedOn: ymd(x?.submittedOn), fileKey: x?.fileKey ?? null, overdue: !x?.submittedOn && d.dueDate < t, daysLeft: daysBetween(t, d.dueDate) });
      }
    if (a.limitExpiry) {
      const exp = ymd(a.limitExpiry)!;
      const period = exp.slice(0, 4);
      const x = done.get(`${a.id}|LIMIT_RENEWAL|${period}`);
      if (x?.submittedOn || daysBetween(t, exp) <= renewDays) items.push({ bankAccountId: a.id, account: a.name, bank: a.bank, kind: 'LIMIT_RENEWAL', period, dueDate: exp, submittedOn: ymd(x?.submittedOn), fileKey: x?.fileKey ?? null, overdue: !x?.submittedOn && exp < t, daysLeft: daysBetween(t, exp) });
    }
  }
  items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return { day, renewDays, items, accounts: accts.map((a) => ({ id: a.id, name: a.name, kind: a.kind })) };
}

export async function saveBankSubmission(f: Form, user: AuthUser) {
  const bankAccountId = f.id('bankAccountId', 'Bank account');
  const kind = f.oneOf('kind', ['STOCK_STATEMENT', 'LIMIT_RENEWAL'] as const);
  const period = f.req('period', 'Period', 10);
  const file = f.file('file');
  let up: { fileKey: string; fileName: string } | null = null;
  if (file) {
    if (file.size > 15 * 1024 * 1024) throw new UserError('File over 15 MB.');
    const key = await archiveFile('accounts/bank-submissions', cleanFileName(file.name), Buffer.from(await file.arrayBuffer()), file.type || 'application/octet-stream');
    if (!key) throw new UserError('File storage (S3) is not set up – save without the copy and upload later.');
    up = { fileKey: key, fileName: file.name };
  }
  const data = { dueDate: f.reqDate('dueDate', 'Due date'), submittedOn: f.reqDate('submittedOn', 'Submitted on'), remarks: f.str('remarks', 300), ...(up ?? {}) };
  const key = { bankAccountId_kind_period: { bankAccountId, kind, period } };
  const r = await prisma.accBankSubmission.upsert({ where: key, create: { bankAccountId, kind, period, ...data, createdByName: user.name }, update: data });
  await logEdit('acc_bank_submissions', r.id, 'submitted_on', null, { kind, period, submittedOn: ymd(data.submittedOn), file: up?.fileName ?? null }, user);
}

