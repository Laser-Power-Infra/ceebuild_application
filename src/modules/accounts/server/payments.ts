import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { normRef } from '@/lib/finance/profit';
import { addDays, weekStart } from '@/lib/accounts/dates';
import { planCan, threeWay, THREE_WAY_LABEL, type PlanStatus, type ThreeWayStatus } from '@/lib/accounts/matching';
import { getPayablesSummary } from '@/modules/finance/server/outstanding';
import { accSettings, asDate, dec, Form, logCreate, logEdit, sNum, today, ymd } from './common';

// Payables: three-way match (PO <-> GRN <-> bill) and the weekly payment plan (maker = Accounts, checker = Puja).
// PO + GRN from the ERP PO register (erp_po_lines: PO qty, GRN qty, rate); bill = Tally purchase (T05) by our PO ref.

export interface ThreeWayRow {
  poNo: string | null;
  party: string | null;
  poQty: number | null;
  poRate: number | null;
  grnQty: number | null;
  billQty: number | null;
  billAmount: number | null;
  billRate: number | null;
  bills: string[];
  status: ThreeWayStatus;
  label: string;
  note: string;
}

export async function threeWayMatch(): Promise<{ loaded: { erp: boolean; tally: boolean }; rows: ThreeWayRow[]; byPo: Map<string, ThreeWayStatus> }> {
  const s = await accSettings();
  const tol = { qtyPct: sNum(s, 'THREE_WAY_QTY_TOL_PCT', 1) ?? 1, ratePct: sNum(s, 'THREE_WAY_RATE_TOL_PCT', 1) ?? 1 };
  const [po, bills] = await Promise.all([
    prisma.erpPoLine.findMany({ where: { poNo: { not: null } }, select: { poNo: true, party: true, rate: true, poQty: true, grnQty: true } }),
    prisma.tlPurchase.findMany({ select: { orderRef: true, partyName: true, qty: true, amount: true, supplierInvoiceNo: true, voucherNo: true } }),
  ]);
  const groups = new Map<string, { poNo: string | null; party: string | null; poQty: number; poVal: number; grnQty: number; billQty: number; billAmount: number; bills: Set<string>; hasPo: boolean; hasBill: boolean }>();
  const g = (key: string, poNo: string | null, party: string | null) => {
    let x = groups.get(key);
    if (!x) groups.set(key, (x = { poNo, party, poQty: 0, poVal: 0, grnQty: 0, billQty: 0, billAmount: 0, bills: new Set(), hasPo: false, hasBill: false }));
    return x;
  };
  for (const l of po) {
    const x = g(normRef(l.poNo), l.poNo, l.party);
    const q = dec(l.poQty) ?? 0;
    x.hasPo = true;
    x.poQty += q;
    x.poVal += q * (dec(l.rate) ?? 0);
    x.grnQty += dec(l.grnQty) ?? 0;
  }
  for (const b of bills) {
    const key = b.orderRef ? normRef(b.orderRef) : `NOPO:${normRef(b.partyName)}:${normRef(b.supplierInvoiceNo ?? b.voucherNo)}`;
    const x = groups.get(key) ?? g(key, null, b.partyName);
    x.hasBill = true;
    x.billQty += dec(b.qty) ?? 0;
    x.billAmount += dec(b.amount) ?? 0;
    if (b.supplierInvoiceNo ?? b.voucherNo) x.bills.add((b.supplierInvoiceNo ?? b.voucherNo)!);
  }
  const rows: ThreeWayRow[] = [];
  const byPo = new Map<string, ThreeWayStatus>();
  for (const [key, x] of groups) {
    const poRate = x.poQty ? Math.round((x.poVal / x.poQty) * 100) / 100 : null;
    const r = threeWay({ poNo: x.hasPo ? x.poNo : null, poQty: x.hasPo ? x.poQty : null, poRate, grnQty: x.hasPo ? x.grnQty : null, billQty: x.hasBill ? x.billQty : null, billAmount: x.hasBill ? x.billAmount : null }, tol);
    if (!x.hasPo && !x.hasBill) continue;
    if (x.hasPo && !x.hasBill && !x.grnQty) continue; // open PO, nothing received yet – not a payables item
    byPo.set(key, r.status);
    rows.push({ poNo: x.poNo, party: x.party, poQty: x.hasPo ? x.poQty : null, poRate, grnQty: x.hasPo ? x.grnQty : null, billQty: x.hasBill ? x.billQty : null, billAmount: x.hasBill ? x.billAmount : null, billRate: r.billRate, bills: [...x.bills].slice(0, 6), status: r.status, label: THREE_WAY_LABEL[r.status], note: r.note });
  }
  rows.sort((a, b) => (a.status === 'MATCHED' ? 1 : 0) - (b.status === 'MATCHED' ? 1 : 0) || String(a.party).localeCompare(String(b.party)));
  return { loaded: { erp: po.length > 0, tally: bills.length > 0 }, rows, byPo };
}

// ---------------------------------------------------------------- weekly payment plan
export async function paymentPlanView(week?: string | null) {
  const ws = weekStart(week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? week : today());
  const [plan, payables, tw, s, recent] = await Promise.all([
    prisma.accPaymentPlan.findUnique({ where: { weekStart: asDate(ws)! }, include: { lines: { where: { deletedAt: null }, orderBy: [{ priority: 'asc' }, { dueDate: 'asc' }] } } }),
    getPayablesSummary(),
    threeWayMatch(),
    accSettings(),
    prisma.accPaymentPlan.findMany({ orderBy: { weekStart: 'desc' }, take: 8, select: { id: true, weekStart: true, status: true, approvedByName: true } }),
  ]);
  const inPlan = new Set((plan?.lines ?? []).map((l) => `${normRef(l.party)}|${normRef(l.billRef)}`));
  const weekEnd = addDays(ws, 6);
  const candidates = payables.rows
    .filter((r) => !inPlan.has(`${normRef(r.party)}|${normRef(r.billRef)}`))
    .filter((r) => !r.dueDate || r.dueDate <= addDays(weekEnd, 7))
    .map((r) => ({ party: r.party, billRef: r.billRef, billDate: r.billDate, dueDate: r.dueDate, amount: r.amount, overdueDays: r.overdueDays, group: r.group, threeWay: r.supplierPoRef ? (tw.byPo.get(normRef(r.supplierPoRef)) ?? null) : null }));
  return {
    weekStart: ws,
    weekEnd,
    approver: s.PAYMENT_PLAN_APPROVER?.text ?? 'Puja Agarwal',
    plan: plan && {
      id: plan.id, status: plan.status as PlanStatus, preparedByName: plan.preparedByName, preparedById: plan.preparedById, submittedAt: plan.submittedAt?.toISOString() ?? null, approvedByName: plan.approvedByName, approvedAt: plan.approvedAt?.toISOString() ?? null, decisionRemark: plan.decisionRemark,
      lines: plan.lines.map((l) => ({ id: l.id, party: l.party, billRef: l.billRef, billDate: ymd(l.billDate), dueDate: ymd(l.dueDate), category: l.category, amountDue: dec(l.amountDue), proposed: dec(l.proposedAmount)!, approved: dec(l.approvedAmount), threeWay: l.threeWayStatus, priority: l.priority, paidDate: ymd(l.paidDate), paidAmount: dec(l.paidAmount), remarks: l.remarks })),
    },
    payablesLoaded: payables.loaded,
    candidates,
    recent: recent.map((r) => ({ id: r.id, weekStart: ymd(r.weekStart)!, status: r.status, approvedByName: r.approvedByName })),
  };
}

async function planFor(ws: string, user: AuthUser) {
  const existing = await prisma.accPaymentPlan.findUnique({ where: { weekStart: asDate(ws)! } });
  if (existing) return existing;
  const p = await prisma.accPaymentPlan.create({ data: { weekStart: asDate(ws)!, preparedByName: user.name, preparedById: user.id } });
  await logCreate('acc_payment_plans', p.id, { weekStart: ws }, user);
  return p;
}
const check = (msg: string | null) => {
  if (msg) throw new UserError(msg);
};

export async function addPlanLine(f: Form, user: AuthUser) {
  const ws = weekStart(f.req('weekStart', 'Week'));
  const plan = await planFor(ws, user);
  check(planCan('edit', { status: plan.status as PlanStatus, preparedById: plan.preparedById }, user));
  const data = {
    planId: plan.id,
    party: f.req('party', 'Party', 160),
    billRef: f.str('billRef', 120),
    billDate: f.date('billDate'),
    dueDate: f.date('dueDate'),
    category: f.oneOf('category', ['SUPPLIER', 'JOB_WORK', 'CONTRACTOR', 'TRANSPORT', 'STATUTORY', 'LOAN', 'SALARY', 'CAPEX', 'OTHER'] as const, 'SUPPLIER'),
    amountDue: f.num('amountDue', 'Amount due'),
    proposedAmount: f.reqNum('proposedAmount', 'Proposed amount'),
    threeWayStatus: f.str('threeWayStatus', 40),
    priority: f.oneOf('priority', ['HIGH', 'NORMAL', 'LOW'] as const, 'NORMAL'),
    remarks: f.str('remarks'),
  };
  if (data.proposedAmount <= 0) throw new UserError('Proposed amount must be above 0.');
  const l = await prisma.accPaymentPlanLine.create({ data });
  await prisma.accPaymentPlan.update({ where: { id: plan.id }, data: { preparedByName: user.name, preparedById: user.id } });
  await logCreate('acc_payment_plan_lines', l.id, data, user);
}

export async function removePlanLine(f: Form, user: AuthUser) {
  const id = f.id('id');
  const l = await prisma.accPaymentPlanLine.findUnique({ where: { id }, include: { plan: true } });
  if (!l) throw new UserError('Line not found.');
  check(planCan('edit', { status: l.plan.status as PlanStatus, preparedById: l.plan.preparedById }, user));
  await prisma.accPaymentPlanLine.update({ where: { id }, data: { deletedAt: new Date() } });
  await logEdit('acc_payment_plan_lines', id, 'deleted_at', null, new Date().toISOString(), user);
}

export async function planDecision(f: Form, user: AuthUser) {
  const id = f.id('planId', 'Plan');
  const action = f.oneOf('decision', ['SUBMIT', 'APPROVE', 'REJECT', 'REOPEN'] as const);
  const plan = await prisma.accPaymentPlan.findUnique({ where: { id }, include: { lines: { where: { deletedAt: null } } } });
  if (!plan) throw new UserError('Plan not found.');
  const st = { status: plan.status as PlanStatus, preparedById: plan.preparedById };
  const remark = f.str('remark');
  let data: Record<string, unknown>;
  if (action === 'SUBMIT') {
    check(planCan('submit', st, user));
    if (!plan.lines.length) throw new UserError('Add at least one payment line first.');
    data = { status: 'SUBMITTED', submittedAt: new Date(), preparedByName: user.name, preparedById: user.id, decisionRemark: null };
  } else if (action === 'REOPEN') {
    check(planCan('reopen', st, user));
    data = { status: 'DRAFT', approvedByName: null, approvedAt: null };
  } else {
    check(planCan('approve', st, user));
    if (action === 'REJECT' && !remark) throw new UserError('A remark is required to reject.');
    data = { status: action === 'APPROVE' ? 'APPROVED' : 'REJECTED', approvedByName: user.name, approvedAt: new Date(), decisionRemark: remark };
    if (action === 'APPROVE') {
      // Approved amount per line = typed override (approved_<id>) else the proposal.
      for (const l of plan.lines) {
        const v = f.num(`approved_${l.id}`, 'Approved amount');
        await prisma.accPaymentPlanLine.update({ where: { id: l.id }, data: { approvedAmount: v ?? l.proposedAmount } });
      }
    }
  }
  await prisma.accPaymentPlan.update({ where: { id }, data });
  await logEdit('acc_payment_plans', id, 'status', plan.status, { action, ...data }, user);
}

export async function markPaid(f: Form, user: AuthUser) {
  const id = f.id('id');
  const l = await prisma.accPaymentPlanLine.findUnique({ where: { id }, include: { plan: true } });
  if (!l) throw new UserError('Line not found.');
  check(planCan('markPaid', { status: l.plan.status as PlanStatus, preparedById: l.plan.preparedById }, user));
  const data = { paidDate: f.reqDate('paidDate', 'Paid date'), paidAmount: f.reqNum('paidAmount', 'Paid amount') };
  const cap = dec(l.approvedAmount) ?? dec(l.proposedAmount)!;
  if (data.paidAmount > cap + 0.5) throw new UserError(`Paid amount is above the approved Rs ${cap.toLocaleString('en-IN')} – add it to next week's plan for approval.`);
  await prisma.accPaymentPlanLine.update({ where: { id }, data });
  await logEdit('acc_payment_plan_lines', id, 'paid', { paidDate: ymd(l.paidDate), paidAmount: dec(l.paidAmount) }, { paidDate: ymd(data.paidDate), paidAmount: data.paidAmount }, user);
}
