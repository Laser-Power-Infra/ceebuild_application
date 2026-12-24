import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { addDays, weekStart } from '@/lib/accounts/dates';
import { applyScenario, buildCashFlow, cashAlertText, expectedCollection, forecastVsActual, monthlyFlows, paymentPattern, redWeeksWithin, SCENARIOS, weeklyFlows, type CashFlowResult, type Flow, type Scenario } from '@/lib/accounts/cashflow';
import { complianceDueDates } from '@/lib/accounts/registers';
import { getPayablesSummary, getReceivablesSummary } from '@/modules/finance/server/outstanding';
import { normRef } from '@/lib/finance/profit';
import { bankPosition, cashAt } from './banking';
import { accSettings, asDate, dec, Form, logCreate, logEdit, sNum, today, ymd } from './common';

// Rolling 13-week cash flow (agreed 01-12-2026). Every flow names its source; figures that need a pending input
// (minimum cash, salaries, job work, to-buy RM rate) are listed as notes and left out, never guessed.

const HORIZON_DAYS = 13 * 7;

export async function cashFlows(): Promise<{ flows: Flow[]; notes: string[]; opening: number; openingNote: string | null; minCash: number | null }> {
  const t = today();
  const to = addDays(weekStart(t), HORIZON_DAYS - 1);
  // Speed 24-12-2026: the 12 independent reads below start together (were one Neon round trip after another); processing order unchanged.
  const [s, pos, insts, paid, rec, rel, lines, pay, ind, comp, loans, items] = await Promise.all([
    accSettings(),
    bankPosition(),
    prisma.accBankInstrument.findMany({ where: { deletedAt: null, status: { notIn: ['FUNDED', 'RELEASED', 'CLAIMED', 'CLOSED'] }, kind: { in: ['LC_RECEIVED', 'BOE', 'BILL_DISCOUNT', 'MSME_VBD'] } } }),
    prisma.collection.findMany({ where: { invoiceId: { not: null } }, select: { receiptDate: true, amount: true, invoice: { select: { invoiceDate: true } }, order: { select: { client: true } } } }),
    getReceivablesSummary(t),
    prisma.orderSecurity.findMany({ where: { kind: { in: ['RETENTION', 'SD'] }, status: 'ACTIVE', expiryDate: { not: null, lte: asDate(to)! } } }),
    prisma.accPaymentPlanLine.findMany({ where: { deletedAt: null, paidDate: null, plan: { status: { in: ['DRAFT', 'SUBMITTED', 'APPROVED'] } } }, include: { plan: { select: { weekStart: true, status: true } } } }),
    getPayablesSummary(t),
    prisma.rmIndentLine.findMany({ where: { indent: { status: 'ISSUED' }, orderedToKind: { in: ['SUPPLIER', 'LOCAL_PURCHASE', 'NOT_ORDERED'] } }, select: { orderedToKind: true, orderedToName: true, orderRate: true, deliveryDate: true, wtKg: true, kgPerM: true, bars: true, bufferBars: true, orderedBars: true, barLengthMm: true } }),
    prisma.accComplianceItem.findMany({ where: { active: true, estAmount: { not: null } } }),
    prisma.accBankAccount.findMany({ where: { deletedAt: null, active: true, emiAmount: { not: null }, emiDay: { not: null } } }),
    prisma.accCashItem.findMany({ where: { deletedAt: null } }),
  ]);
  const notes: string[] = [];
  const flows: Flow[] = [];

  const opening = pos.total ?? 0;
  const openingNote = pos.total === null ? 'No bank balance entered – opening cash taken as 0 (enter balances under Banking).' : pos.oldest && pos.oldest < addDays(t, -7) ? `Oldest bank balance is of ${pos.oldest} – update it.` : null;
  const minCash = sNum(s, 'MIN_CASH_LEVEL');
  if (minCash === null) notes.push('Minimum cash level is a pending input – no week is marked red until it is set (Accounts › Settings).');

  // ---- inflows: LC / BOE / discounting first (their orders' receivables are not counted twice)
  const coveredOrders = new Set<number>();
  for (const i of insts) {
    const d = ymd(i.fundDate) ?? ymd(i.dueDate);
    if (i.kind === 'LC_RECEIVED' && insts.some((b) => b.kind === 'BOE' && b.parentId === i.id)) continue; // the BOE carries the date
    if (!d) {
      notes.push(`${i.kind} ${i.refNo ?? `#${i.id}`} (Rs ${dec(i.amount)?.toLocaleString('en-IN')}) has no fund / due date – not in the cash flow.`);
      continue;
    }
    if (i.orderId) coveredOrders.add(i.orderId);
    flows.push({ date: d, direction: 'IN', category: i.kind === 'BILL_DISCOUNT' || i.kind === 'MSME_VBD' ? 'DISCOUNTING' : 'LC_BOE', amount: dec(i.amount) ?? 0, label: `${i.kind} ${i.refNo ?? ''}${i.placeholder ? ' (placeholder)' : ''}`, source: 'Banking register', firm: i.status === 'ACCEPTED' });
  }

  // ---- receivables at the client's actual payment pattern (app invoices -> collections)
  const pattern = paymentPattern(paid.filter((p) => p.invoice && p.order.client).map((p) => ({ client: p.order.client!, invoiceDate: ymd(p.invoice!.invoiceDate)!, receiptDate: ymd(p.receiptDate)!, amount: dec(p.amount) ?? 0 })));
  const defDays = sNum(s, 'DEFAULT_COLLECTION_DAYS', 45) ?? 45;
  if (rec.loaded) {
    for (const r of rec.rows) {
      if (r.orderId && coveredOrders.has(r.orderId)) continue;
      const e = expectedCollection({ client: r.party, billDate: r.billDate, dueDate: r.dueDate }, pattern, defDays, t);
      flows.push({ date: e.date, direction: 'IN', category: 'RECEIVABLE', amount: r.amount - (r.retention ?? 0), label: `${r.party} ${r.billRef} (${e.basis})`, source: 'Tally T10' });
    }
  } else {
    const invs = await prisma.invoice.findMany({ select: { id: true, orderId: true, invoiceNo: true, invoiceDate: true, dueDate: true, totalAmount: true, order: { select: { client: true } }, collections: { select: { amount: true, retention: true } } } });
    for (const i of invs) {
      const bal = i.totalAmount.toNumber() - i.collections.reduce((a, c) => a + c.amount.toNumber() + (dec(c.retention) ?? 0), 0);
      if (bal <= 1 || coveredOrders.has(i.orderId)) continue;
      const e = expectedCollection({ client: i.order.client ?? '', billDate: ymd(i.invoiceDate), dueDate: ymd(i.dueDate) }, pattern, defDays, t);
      flows.push({ date: e.date, direction: 'IN', category: 'RECEIVABLE', amount: bal, label: `${i.order.client ?? ''} ${i.invoiceNo} (${e.basis})`, source: 'App invoices (Tally T10 not loaded)' });
    }
    notes.push('Tally T10 not loaded – receivables from app invoices less collections.');
  }
  // retention / SD releases with a release (expiry) date
  for (const r of rel) flows.push({ date: ymd(r.expiryDate)!, direction: 'IN', category: 'RELEASE', amount: r.amount.toNumber(), label: `${r.kind} release ${r.refNo ?? ''}`, source: 'Billing › PBG / LC / Retention' });

  // ---- outflows: payment plans, then the rest of the payables by due date
  const planned = new Set<string>();
  for (const l of lines) {
    planned.add(`${normRef(l.party)}|${normRef(l.billRef)}`);
    flows.push({ date: ymd(l.plan.weekStart)!, direction: 'OUT', category: ['JOB_WORK', 'CONTRACTOR'].includes(l.category) ? 'JOB_WORK' : l.category === 'STATUTORY' ? 'STATUTORY' : l.category === 'LOAN' ? 'LOAN' : l.category === 'CAPEX' ? 'CAPEX' : 'SUPPLIER', amount: dec(l.approvedAmount) ?? dec(l.proposedAmount)!, label: `${l.party} ${l.billRef ?? ''} (plan ${l.plan.status.toLowerCase()})`, source: 'Payment plan' });
  }
  if (pay.loaded) {
    for (const p of pay.rows) {
      if (planned.has(`${normRef(p.party)}|${normRef(p.billRef)}`)) continue;
      flows.push({ date: p.dueDate ?? t, direction: 'OUT', category: p.group === 'GALV_JOBWORK' || p.group === 'FAB_CONTRACTORS' ? 'JOB_WORK' : 'SUPPLIER', amount: p.amount, label: `${p.party} ${p.billRef}`, source: 'Tally T11' });
    }
  } else notes.push('Tally T11 not loaded – supplier payables only from payment plans.');

  // RM ordered (committed) and RM to buy (indent lines not ordered) – issued indents only (Puja 11-12-2026: a Draft, not
  // issued, indent is not under RM indents; it counts here once issued).
  const credit = sNum(s, 'RM_CREDIT_DAYS', 0) ?? 0;
  const toBuyRate = sNum(s, 'CASH_RM_RATE_PER_KG');
  let toBuyKg = 0;
  for (const l of ind) {
    const kgm = dec(l.kgPerM);
    const kg = kgm !== null ? ((l.orderedBars ?? l.bars + l.bufferBars) * l.barLengthMm * kgm) / 1000 : (dec(l.wtKg) ?? 0);
    if (l.orderedToKind === 'NOT_ORDERED') {
      toBuyKg += kg;
      continue;
    }
    const d = ymd(l.deliveryDate);
    const rate = dec(l.orderRate);
    if (!d || rate === null || d < addDays(t, -credit)) continue; // delivered earlier = in payables
    flows.push({ date: addDays(d, credit), direction: 'OUT', category: 'RM_COMMITTED', amount: Math.round(kg * rate), label: `${l.orderedToName ?? 'RM'} ${Math.round(kg)} kg @ ${rate} (excl. GST)`, source: 'RM indent – ordered' });
  }
  if (toBuyKg > 0) {
    if (toBuyRate === null) notes.push(`RM to buy: ${Math.round(toBuyKg).toLocaleString('en-IN')} kg on open indents not yet ordered – left out until "RM rate for to-buy indent lines" is set.`);
    else flows.push({ date: addDays(t, 7), direction: 'OUT', category: 'RM_TO_BUY', amount: Math.round(toBuyKg * toBuyRate), label: `${Math.round(toBuyKg)} kg @ ${toBuyRate}`, source: 'RM indent – not ordered' });
  }

  // salaries, job work, statutory, loans
  const sal = sNum(s, 'CASH_SALARY_MONTHLY');
  if (sal === null) notes.push('Salaries per month is a pending input – not included.');
  else flows.push(...monthlyFlows(t, to, sNum(s, 'SALARY_PAY_DAY', 7) ?? 7, { direction: 'OUT', category: 'SALARY', amount: sal, label: 'Salaries & wages', source: 'Settings' }));
  const jw = sNum(s, 'CASH_JOBWORK_WEEKLY');
  if (jw === null) notes.push('Job work / contractor payments per week is a pending input – only billed job work (T11 / plan) is included.');
  else flows.push(...weeklyFlows(addDays(weekStart(t), 4), to, { direction: 'OUT', category: 'JOB_WORK', amount: jw, label: 'Job work / contractors (weekly)', source: 'Settings' }));
  for (const c of comp) for (const d of complianceDueDates({ ...c, estAmount: dec(c.estAmount) }, t, to)) flows.push({ date: d.due, direction: 'OUT', category: 'STATUTORY', amount: dec(c.estAmount)!, label: `${c.name} ${d.period}`, source: 'Compliance calendar' });
  for (const l of loans) flows.push(...monthlyFlows(t, to, l.emiDay!, { direction: 'OUT', category: 'LOAN', amount: dec(l.emiAmount)!, label: `${l.name} EMI / interest`, source: 'Banking – loans' }));

  // manual items (capex, releases, other)
  for (const i of items) {
    const base = { direction: i.direction as 'IN' | 'OUT', category: i.category, amount: i.amount.toNumber(), label: `${i.party ?? ''} ${i.remarks ?? ''}`.trim() || i.category, source: `Manual #${i.id}${i.scenario !== 'ALL' ? ` (${i.scenario})` : ''}` };
    const from = ymd(i.itemDate)!;
    const until = ymd(i.untilDate) ?? to;
    const tagged = (fs: Flow[]) => fs.map((f) => ({ ...f, label: `${f.label}`, source: base.source }));
    if (i.recurrence === 'WEEKLY') flows.push(...tagged(weeklyFlows(from < t ? t : from, until < to ? until : to, base)));
    else if (i.recurrence === 'MONTHLY') flows.push(...tagged(monthlyFlows(from < t ? t : from, until < to ? until : to, Number(from.slice(8, 10)), base)));
    else flows.push({ ...base, date: from });
  }
  return { flows, notes, opening, openingNote, minCash };
}

const scenarioOf = (k: string | null | undefined): Scenario => ((SCENARIOS as readonly string[]).includes(String(k ?? '').toUpperCase()) ? (String(k).toUpperCase() as Scenario) : 'BASE');

export async function cashFlowView(scenarioKey?: string | null): Promise<{ scenario: Scenario; result: CashFlowResult; flows: Flow[]; notes: string[]; openingNote: string | null; alertWeeks: number; alert: string | null; vsActual: ReturnType<typeof forecastVsActual> | null; snapshotOf: string | null }> {
  const scenario = scenarioOf(scenarioKey);
  const t = today();
  // Speed 24-12-2026: settings, flows and the last snapshot read side by side; the weeks' actual cash read together.
  const [s, { flows: all, notes, opening, openingNote, minCash }, snap] = await Promise.all([
    accSettings(),
    cashFlows(),
    prisma.accCashSnapshot.findFirst({ where: { scenario, weekStart: { lt: asDate(weekStart(t))! } }, orderBy: { weekStart: 'desc' } }),
  ]);
  const manualScen = (f: Flow) => !/\((BASE|BEST|WORST)\)$/.test(f.source ?? '') || f.source!.endsWith(`(${scenario})`);
  const base = all.filter(manualScen);
  const params = scenario === 'BEST' ? { inflowShiftDays: -(sNum(s, 'SCENARIO_BEST_DELAY_DAYS', 7) ?? 7), inflowPct: 100 } : scenario === 'WORST' ? { inflowShiftDays: sNum(s, 'SCENARIO_WORST_DELAY_DAYS', 21) ?? 21, inflowPct: sNum(s, 'SCENARIO_WORST_INFLOW_PCT', 80) ?? 80 } : { inflowShiftDays: 0, inflowPct: 100 };
  const flows = applyScenario(base, params);
  const result = buildCashFlow({ today: t, opening, minCash, flows });
  const alertWeeks = sNum(s, 'RED_WEEK_ALERT_WEEKS', 4) ?? 4;
  // forecast vs actual: the latest snapshot taken at least a week ago
  let vsActual = null;
  if (snap) {
    const weeks = (snap.weeks as { start: string; end: string; closing: number }[]).filter((w) => w.end < t);
    const actual = new Map<string, number | null>();
    const cash = await Promise.all(weeks.map((w) => cashAt(w.end)));
    weeks.forEach((w, i) => actual.set(w.end, cash[i]));
    vsActual = forecastVsActual(weeks, (d) => actual.get(d) ?? null);
  }
  return { scenario, result, flows: flows.sort((a, b) => a.date.localeCompare(b.date)), notes, openingNote, alertWeeks, alert: cashAlertText(result, alertWeeks), vsActual, snapshotOf: snap ? ymd(snap.weekStart) : null };
}

/** Freeze this week's forecast (for forecast vs actual learning). One per week + scenario; re-taking replaces it. */
export async function takeSnapshot(f: Form, user: AuthUser) {
  const v = await cashFlowView(f.str('scenario'));
  const ws = asDate(v.result.start)!;
  const weeks = v.result.weeks.map((w) => ({ start: w.start, end: w.end, inflow: w.inflow, outflow: w.outflow, closing: w.closing, red: w.red }));
  const r = await prisma.accCashSnapshot.upsert({ where: { weekStart_scenario: { weekStart: ws, scenario: v.scenario } }, create: { weekStart: ws, scenario: v.scenario, opening: v.result.opening, weeks, createdByName: user.name }, update: { opening: v.result.opening, weeks, createdByName: user.name, createdAt: new Date() } });
  await logEdit('acc_cash_snapshots', r.id, 'weeks', null, { weekStart: v.result.start, scenario: v.scenario }, user);
}

export async function saveCashItem(f: Form, user: AuthUser) {
  const direction = f.oneOf('direction', ['IN', 'OUT'] as const);
  const data = {
    itemDate: f.reqDate('itemDate', 'Date'),
    direction,
    category: f.oneOf('category', direction === 'IN' ? (['RELEASE', 'DISCOUNTING', 'LC_BOE', 'OTHER_IN'] as const) : (['CAPEX', 'LOAN', 'SALARY', 'JOB_WORK', 'STATUTORY', 'SUPPLIER', 'OTHER_OUT'] as const)),
    party: f.str('party', 120),
    amount: f.reqNum('amount', 'Amount'),
    recurrence: f.oneOf('recurrence', ['NONE', 'WEEKLY', 'MONTHLY'] as const, 'NONE'),
    untilDate: f.date('untilDate'),
    scenario: f.oneOf('scenario', ['ALL', ...SCENARIOS] as const, 'ALL'),
    remarks: f.str('remarks'),
  };
  if (data.amount <= 0) throw new UserError('Amount must be above 0.');
  const r = await prisma.accCashItem.create({ data: { ...data, createdByName: user.name } });
  await logCreate('acc_cash_items', r.id, data, user);
}
export async function deleteCashItem(f: Form, user: AuthUser) {
  const id = f.id('id');
  await prisma.accCashItem.update({ where: { id }, data: { deletedAt: new Date() } });
  await logEdit('acc_cash_items', id, 'deleted_at', null, new Date().toISOString(), user);
}
export async function cashItems() {
  const rows = await prisma.accCashItem.findMany({ where: { deletedAt: null }, orderBy: { itemDate: 'asc' } });
  return rows.map((r) => ({ id: r.id, date: ymd(r.itemDate)!, direction: r.direction, category: r.category, party: r.party, amount: r.amount.toNumber(), recurrence: r.recurrence, until: ymd(r.untilDate), scenario: r.scenario, remarks: r.remarks }));
}

/** n8n /api/n8n/cash-alert: red weeks within the alert window (base scenario). */
export async function cashAlert() {
  const s = await accSettings();
  const v = await cashFlowView('BASE');
  const red = redWeeksWithin(v.result, v.alertWeeks);
  const autoSend = (sNum(s, 'CASH_ALERT_AUTO_SEND', 0) ?? 0) === 1;
  return {
    asOf: today(),
    minCash: v.result.minCash,
    minCashPending: v.result.minCash === null,
    alertWeeks: v.alertWeeks,
    redWeeks: red.map((w) => ({ week: w.index, start: w.start, closing: w.closing, gap: w.gap })),
    alert: red.length > 0,
    send: red.length > 0 && autoSend,
    wouldSend: red.length > 0 && !autoSend,
    message: v.alert,
  };
}
