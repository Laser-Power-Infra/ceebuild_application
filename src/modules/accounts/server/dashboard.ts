import 'server-only';
import { prisma } from '@/lib/prisma';
import { addDays, nextMonthly, weekStart } from '@/lib/accounts/dates';
import { dueItem, dueStrip, INSTRUMENT_LABEL, type DueItem } from '@/lib/accounts/registers';
import { getPayablesSummary, getReceivablesSummary } from '@/modules/finance/server/outstanding';
import { bankPosition, instrumentRegister } from './banking';
import { cashFlowView } from './cashflow';
import { accSettings, asDate, dec, orderLabels, sNum, today, ymd } from './common';
import { statutoryView } from './statutory';
import { r3DueItems } from './dueItems';

// Accounts dashboard (spec §2 + §7C): the accountant's opening screen starts with the Due dates strip (each item
// with its trigger = what to do now), then to-bill, receivables, payables, bank position, cash red weeks, registers.

/** Dispatches without an invoice (to bill) – all of them, so the tile count equals its list (/drill/to-bill). "No dispatch without invoice" itself is enforced by the dispatch screens. */
export async function toBill() {
  const rows = await prisma.dispatch.findMany({ where: { invoiceNo: null, invoices: { none: {} } }, orderBy: { dispatchDate: 'asc' }, select: { id: true, orderId: true, dispatchDate: true, wtKg: true, vehicleNo: true } });
  const labels = await orderLabels(rows.map((r) => r.orderId));
  return rows.map((r) => ({ id: r.id, orderId: r.orderId, po: labels.get(r.orderId)?.po ?? '', client: labels.get(r.orderId)?.client ?? null, date: ymd(r.dispatchDate)!, wtKg: dec(r.wtKg), vehicleNo: r.vehicleNo }));
}

export async function accountsDashboard() {
  const t = today();
  const s = await accSettings();
  const stripDays = sNum(s, 'DUE_STRIP_DAYS', 14) ?? 14;
  const [bills, rec, pay, bank, inst, stat, cash, plan, loans] = await Promise.all([
    toBill(),
    getReceivablesSummary(t),
    getPayablesSummary(t),
    bankPosition(),
    instrumentRegister(),
    statutoryView(),
    cashFlowView('BASE'),
    prisma.accPaymentPlan.findUnique({ where: { weekStart: asDate(weekStart(t))! }, select: { status: true } }),
    prisma.accBankAccount.findMany({ where: { deletedAt: null, active: true, emiDay: { not: null }, emiAmount: { not: null } } }),
  ]);
  const items: DueItem[] = [];
  for (const c of stat.calendar) if (!c.filedOn) items.push(dueItem(c.due, t, { kind: 'STATUTORY', title: `${c.name} (${c.period})`, trigger: c.due < t ? 'Overdue – file / pay now and record the ack' : 'Prepare and file; record the ack no.', href: '/accounts/statutory#calendar', amount: c.estAmount }));
  for (const l of stat.licences) if (l.expiryDate && l.level !== 'OK') items.push(dueItem(l.expiryDate, t, { kind: 'LICENCE', title: `${l.name} expires`, trigger: l.level === 'EXPIRED' ? 'EXPIRED – renew now (red on Home)' : `Start renewal${l.owner ? ` (${l.owner})` : ''}`, href: '/accounts/statutory#licences' }));
  for (const p of stat.policies) if (p.expiryDate && p.level !== 'OK') items.push(dueItem(p.expiryDate, t, { kind: 'INSURANCE', title: `${p.kind} insurance expires`, trigger: p.level === 'EXPIRED' ? 'EXPIRED – renew now' : 'Get renewal quote', href: '/accounts/statutory#insurance', amount: p.premium }));
  for (const i of inst.list) {
    if (!i.open) continue;
    const watch = i.kind === 'BOE' || i.kind === 'BILL_DISCOUNT' || i.kind === 'MSME_VBD' ? (i.dueDate ?? i.fundDate) : (i.claimExpiryDate ?? i.expiryDate);
    if (watch && ['EXPIRED', 'MGMT', 'D30'].includes(i.alert)) items.push(dueItem(watch, t, { kind: 'BANK', title: `${INSTRUMENT_LABEL[i.kind] ?? i.kind} ${i.refNo ?? ''}${i.po ? ` · ${i.po}` : ''}`, trigger: i.kind === 'BOE' ? 'Follow up fund date with the bank' : i.alert === 'EXPIRED' ? 'Expired – extend / release / close' : 'Extend or release before expiry', href: '/accounts/banking#instruments', amount: i.amount }));
    if (i.followUpDue) items.push(dueItem(i.followUpDue.slice(0, 10), t, { kind: 'FOLLOW_UP', title: `${i.kind} ${i.refNo ?? ''} – ${i.followUpOwner ?? 'follow-up'}`, trigger: i.followUpNote ?? 'Follow up', href: '/accounts/banking#instruments', amount: i.amount }));
  }
  for (const l of loans) items.push(dueItem(nextMonthly(t, l.emiDay!), t, { kind: 'LOAN', title: `${l.name} EMI / interest`, trigger: 'Keep funds in the account', href: '/accounts/banking', amount: dec(l.emiAmount) }));
  const ws = weekStart(t);
  if (!plan || plan.status !== 'APPROVED') items.push(dueItem(ws, t, { kind: 'PAYMENT_PLAN', title: "This week's payment plan", trigger: !plan || plan.status === 'DRAFT' ? 'Prepare and submit for Puja’s approval' : plan.status === 'SUBMITTED' ? 'Waiting for Puja’s approval' : 'Rejected – revise and resubmit', href: '/accounts/payments' }));
  for (const b of bills.filter((x) => x.date < addDays(t, 1)).slice(0, 10)) items.push(dueItem(b.date, t, { kind: 'TO_BILL', title: `Dispatch ${b.date} · ${b.po}`, trigger: 'Raise the invoice', href: `/orders/${b.orderId}?tab=billing` }));
  // r3 (02-12-2026): MSME day-40/45, stock statement / limit renewal, ITC-04 1-year, collections -7, bills on hold.
  items.push(...(await r3DueItems(t).catch(() => [])));
  const strip = dueStrip(items, t, stripDays);
  return {
    asOf: t,
    stripDays,
    strip,
    toBill: { count: bills.length, rows: bills.slice(0, 15) },
    receivables: { loaded: rec.loaded, note: rec.note, ageing: rec.ageing, top: rec.byClient.slice(0, 6) },
    payables: { loaded: pay.loaded, note: pay.note, ageing: pay.ageing, next7: pay.next7.slice(0, 8) },
    bank,
    instruments: { open: inst.list.filter((i) => i.open).length, alerts: inst.list.filter((i) => i.open && ['EXPIRED', 'MGMT', 'D30'].includes(i.alert)).length, pendingFollowUps: inst.list.filter((i) => i.followUpOverdue).length },
    statutory: { expired: stat.expired, missing: stat.missing.length, overdueReturns: stat.calendar.filter((c) => c.overdue).length },
    cash: { redWeeks: cash.result.redWeeks, minCash: cash.result.minCash, lowest: cash.result.lowest, alert: cash.alert, maxGap: cash.result.maxGap },
    plan: plan?.status ?? 'NONE',
  };
}
