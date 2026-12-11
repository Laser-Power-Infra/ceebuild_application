import 'server-only';
import { isCashPayment } from '@/lib/finance/tallySyncMap';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { limitUtilisation } from '@/lib/accounts/cashflow';
import type { BankChargeRow } from '@/lib/finance/profit';
import { matchStatement, parseStatement, type BookEntry } from '@/lib/accounts/matching';
import { BANK_ACCOUNT_KINDS, BOE_STATUSES, CHARGE_KINDS, CLOSED_STATUSES, INSTRUMENT_KINDS, INSTRUMENT_STATUSES, expiryAlert, looksLikeAccountNo } from '@/lib/accounts/registers';
import { accSettings, dec, Form, logCreate, logEdit, orderIdFromPo, orderLabels, sNum, today, ymd } from './common';
import { REAL_RECEIPT_LINE } from '@/lib/finance/tally';

// Banking (spec §2): bank position, limits / loans, BG / PBG / LC / BOE / discounting register with expiry alerts,
// bank charges allocated to orders, bank reconciliation. No account numbers are stored (names are checked).

export async function bankPosition() {
  const accounts = await prisma.accBankAccount.findMany({ where: { deletedAt: null }, orderBy: [{ active: 'desc' }, { name: 'asc' }] });
  const balances = await prisma.accBankBalance.findMany({ where: { bankAccountId: { in: accounts.map((a) => a.id) } }, orderBy: { asOf: 'desc' } });
  const latest = new Map<number, (typeof balances)[number]>();
  for (const b of balances) if (!latest.has(b.bankAccountId)) latest.set(b.bankAccountId, b);
  const rows = accounts.map((a) => {
    const b = latest.get(a.id);
    const balance = dec(b?.balance);
    return {
      id: a.id, name: a.name, bank: a.bank, kind: a.kind, active: a.active, limit: dec(a.sanctionedLimit), interestPct: dec(a.interestPct), emiAmount: dec(a.emiAmount), emiDay: a.emiDay, limitExpiry: ymd(a.limitExpiry), remarks: a.remarks,
      balance, asOf: ymd(b?.asOf), ...limitUtilisation({ kind: a.kind, limit: dec(a.sanctionedLimit), balance }),
    };
  });
  const active = rows.filter((r) => r.active && r.kind !== 'TERM_LOAN');
  return {
    rows,
    total: active.every((r) => r.balance === null) ? null : active.reduce((s, r) => s + (r.balance ?? 0), 0),
    headroom: active.reduce((s, r) => s + (r.headroom ?? 0), 0),
    oldest: active.map((r) => r.asOf).filter(Boolean).sort()[0] ?? null,
  };
}

/** Sum of the latest balances on or before `date` (forecast vs actual). */
export async function cashAt(date: string): Promise<number | null> {
  const accts = await prisma.accBankAccount.findMany({ where: { deletedAt: null, active: true, kind: { not: 'TERM_LOAN' } }, select: { id: true } });
  let any = false;
  let sum = 0;
  for (const a of accts) {
    const b = await prisma.accBankBalance.findFirst({ where: { bankAccountId: a.id, asOf: { lte: new Date(`${date}T00:00:00Z`) } }, orderBy: { asOf: 'desc' } });
    if (b) {
      any = true;
      sum += b.balance.toNumber();
    }
  }
  return any ? sum : null;
}

export async function saveBankAccount(f: Form, user: AuthUser) {
  const id = f.int('id');
  const data = {
    name: f.req('name', 'Name', 80),
    bank: f.req('bank', 'Bank', 80),
    kind: f.oneOf('kind', BANK_ACCOUNT_KINDS, 'CURRENT'),
    sanctionedLimit: f.num('sanctionedLimit', 'Limit'),
    interestPct: f.num('interestPct', 'Interest %'),
    emiAmount: f.num('emiAmount', 'EMI'),
    emiDay: f.int('emiDay', 'EMI day'),
    limitExpiry: f.date('limitExpiry', 'Limit renewal'),
    tallyLedger: f.str('tallyLedger', 120),
    remarks: f.str('remarks'),
    active: id ? f.bool('active') : true,
  };
  for (const v of [data.name, data.bank, data.tallyLedger, data.remarks]) if (looksLikeAccountNo(v)) throw new UserError('Do not type bank account numbers – use a short name (e.g. "SBI CC").');
  if (id) {
    const old = await prisma.accBankAccount.findUnique({ where: { id } });
    if (!old || old.deletedAt) throw new UserError('Bank account not found.');
    await prisma.accBankAccount.update({ where: { id }, data });
    await logEdit('acc_bank_accounts', id, 'ALL_FIELDS', old, data, user);
    return id;
  }
  const r = await prisma.accBankAccount.create({ data: { ...data, createdByName: user.name } });
  await logCreate('acc_bank_accounts', r.id, data, user);
  return r.id;
}

export async function saveBalance(f: Form, user: AuthUser) {
  const bankAccountId = f.id('bankAccountId', 'Bank account');
  const asOf = f.reqDate('asOf', 'Date');
  const balance = f.reqNum('balance', 'Balance');
  const remarks = f.str('remarks');
  const old = await prisma.accBankBalance.findUnique({ where: { bankAccountId_asOf: { bankAccountId, asOf } } });
  const r = await prisma.accBankBalance.upsert({ where: { bankAccountId_asOf: { bankAccountId, asOf } }, create: { bankAccountId, asOf, balance, remarks, createdByName: user.name }, update: { balance, remarks, createdByName: user.name } });
  await logEdit('acc_bank_balances', r.id, 'balance', old ? dec(old.balance) : 'NONE (New Record)', { asOf: ymd(asOf), balance }, user);
}

// ---- instruments
export async function instrumentRegister() {
  const [rows, s, secs] = await Promise.all([
    prisma.accBankInstrument.findMany({ where: { deletedAt: null }, orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }] }),
    accSettings(),
    prisma.orderSecurity.findMany({ where: { kind: { in: ['PBG', 'ABG', 'LC'] } }, orderBy: { expiryDate: 'asc' } }),
  ]);
  const alertDays = sNum(s, 'BG_EXPIRY_ALERT_DAYS', 30) ?? 30;
  const t = today();
  const labels = await orderLabels([...rows.map((r) => r.orderId), ...secs.map((x) => x.orderId)]);
  const linked = new Set(rows.map((r) => r.orderSecurityId).filter(Boolean));
  const list = rows.map((r) => {
    const open = !CLOSED_STATUSES.has(r.status);
    const watch = r.kind === 'BOE' || r.kind === 'BILL_DISCOUNT' || r.kind === 'MSME_VBD' ? (ymd(r.dueDate) ?? ymd(r.fundDate)) : (ymd(r.claimExpiryDate) ?? ymd(r.expiryDate));
    const alert = open ? expiryAlert(watch, t, [alertDays], Math.min(15, alertDays)) : { level: 'OK' as const, daysLeft: null };
    return {
      id: r.id, kind: r.kind, refNo: r.refNo, bank: r.bank, counterparty: r.counterparty, amount: dec(r.amount), margin: dec(r.marginAmount), orderId: r.orderId, po: r.orderId ? (labels.get(r.orderId)?.po ?? null) : null, parentId: r.parentId,
      issueDate: ymd(r.issueDate), expiryDate: ymd(r.expiryDate), claimExpiryDate: ymd(r.claimExpiryDate), dueDate: ymd(r.dueDate), fundDate: ymd(r.fundDate), status: r.status, boeStatus: r.boeStatus, placeholder: r.placeholder,
      followUpOwner: r.followUpOwner, followUpDue: r.followUpDue?.toISOString() ?? null, followUpNote: r.followUpNote, remarks: r.remarks, open, alert: alert.level, daysLeft: alert.daysLeft,
      followUpOverdue: open && !!r.followUpDue && r.followUpDue.getTime() < Date.now(),
    };
  });
  const fromBilling = secs
    .filter((x) => !linked.has(x.id))
    .map((x) => ({ id: x.id, kind: x.kind, refNo: x.refNo, bank: x.bank, amount: dec(x.amount), expiryDate: ymd(x.expiryDate), status: x.status, orderId: x.orderId, po: labels.get(x.orderId)?.po ?? null, client: labels.get(x.orderId)?.client ?? null }));
  return { list, fromBilling, alertDays };
}

export async function saveInstrument(f: Form, user: AuthUser) {
  const id = f.int('id');
  const po = f.str('po', 120);
  const data = {
    kind: f.oneOf('kind', INSTRUMENT_KINDS),
    orderId: po ? await orderIdFromPo(po) : null,
    parentId: f.int('parentId'),
    orderSecurityId: f.int('orderSecurityId'),
    refNo: f.str('refNo', 120),
    bank: f.str('bank', 80),
    counterparty: f.str('counterparty', 120),
    amount: f.num('amount', 'Amount') ?? 0,
    marginAmount: f.num('marginAmount', 'Margin'),
    issueDate: f.date('issueDate'),
    expiryDate: f.date('expiryDate'),
    claimExpiryDate: f.date('claimExpiryDate'),
    dueDate: f.date('dueDate'),
    fundDate: f.date('fundDate'),
    status: f.oneOf('status', INSTRUMENT_STATUSES, 'ACTIVE'),
    boeStatus: f.str('boeStatus') ? f.oneOf('boeStatus', BOE_STATUSES) : null,
    placeholder: f.bool('placeholder'),
    followUpOwner: f.str('followUpOwner', 120),
    followUpDue: f.str('followUpDue') ? new Date(`${f.str('followUpDue')}T14:00:00+05:30`) : null,
    followUpNote: f.str('followUpNote'),
    remarks: f.str('remarks', 1000),
  };
  if (looksLikeAccountNo(data.bank) || looksLikeAccountNo(data.remarks)) throw new UserError('Do not store bank account numbers.');
  if (id) {
    const old = await prisma.accBankInstrument.findUnique({ where: { id } });
    if (!old || old.deletedAt) throw new UserError('Entry not found.');
    await prisma.accBankInstrument.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
    await logEdit('acc_bank_instruments', id, 'ALL_FIELDS', old, data, user);
    return id;
  }
  const r = await prisma.accBankInstrument.create({ data: { ...data, createdByName: user.name } });
  await logCreate('acc_bank_instruments', r.id, data, user);
  return r.id;
}

/** Track an order's PBG / ABG / LC (Billing tab) in the banking register (linked, not copied twice). */
export async function trackSecurity(f: Form, user: AuthUser) {
  const sid = f.id('securityId', 'PBG / LC entry');
  const s = await prisma.orderSecurity.findUnique({ where: { id: sid } });
  if (!s) throw new UserError('Entry not found.');
  const dup = await prisma.accBankInstrument.findFirst({ where: { orderSecurityId: sid, deletedAt: null } });
  if (dup) throw new UserError('Already in the banking register.');
  const data = { kind: s.kind === 'LC' ? 'LC_RECEIVED' : s.kind, orderId: s.orderId, orderSecurityId: s.id, refNo: s.refNo, bank: s.bank, amount: s.amount, issueDate: s.issueDate, expiryDate: s.expiryDate, status: s.status === 'ACTIVE' ? 'ACTIVE' : s.status, remarks: s.remarks };
  const r = await prisma.accBankInstrument.create({ data: { ...data, createdByName: user.name } });
  await logCreate('acc_bank_instruments', r.id, { ...data, amount: s.amount.toNumber(), from: `order_securities #${sid}` }, user);
}

export async function softDelete(table: 'acc_bank_instruments' | 'acc_bank_charges' | 'acc_bank_accounts' | 'acc_bank_statement_lines', id: number, user: AuthUser) {
  const now = new Date();
  if (table === 'acc_bank_instruments') await prisma.accBankInstrument.update({ where: { id }, data: { deletedAt: now } });
  else if (table === 'acc_bank_charges') await prisma.accBankCharge.update({ where: { id }, data: { deletedAt: now } });
  else if (table === 'acc_bank_accounts') await prisma.accBankAccount.update({ where: { id }, data: { deletedAt: now } });
  else await prisma.accBankStatementLine.update({ where: { id }, data: { deletedAt: now } });
  await logEdit(table, id, 'deleted_at', null, now.toISOString(), user);
}

// ---- bank charges -> orders
export async function bankCharges(focusId?: number | null) {
  const rows = await prisma.accBankCharge.findMany({ where: { deletedAt: null }, orderBy: { chargeDate: 'desc' }, take: 300 });
  // Drill-down from order profit (?charge=<id>): keep that row on the list even when it is older than the last 300.
  if (focusId && !rows.some((r) => r.id === focusId)) {
    const f = await prisma.accBankCharge.findFirst({ where: { id: focusId, deletedAt: null } });
    if (f) rows.unshift(f);
  }
  const insts = await prisma.accBankInstrument.findMany({ where: { id: { in: rows.map((r) => r.instrumentId).filter((x): x is number => !!x) } }, select: { id: true, kind: true, refNo: true, orderId: true } });
  const instBy = new Map(insts.map((i) => [i.id, i]));
  const labels = await orderLabels(rows.map((r) => r.orderId ?? instBy.get(r.instrumentId ?? 0)?.orderId ?? null));
  const list = rows.map((r) => {
    const inst = r.instrumentId ? instBy.get(r.instrumentId) : undefined;
    const orderId = r.orderId ?? inst?.orderId ?? null;
    return { id: r.id, date: ymd(r.chargeDate)!, kind: r.kind, amount: dec(r.amount)!, gst: dec(r.gstAmount), narration: r.narration, instrument: inst ? `${inst.kind} ${inst.refNo ?? ''}` : null, orderId, po: orderId ? (labels.get(orderId)?.po ?? null) : null, allocated: orderId !== null };
  });
  const byOrder = new Map<string, number>();
  for (const c of list) byOrder.set(c.po ?? 'Not allocated (general)', (byOrder.get(c.po ?? 'Not allocated (general)') ?? 0) + c.amount);
  return { list, byOrder: [...byOrder].map(([po, amount]) => ({ po, amount })).sort((a, b) => b.amount - a.amount) };
}

export async function saveCharge(f: Form, user: AuthUser) {
  const po = f.str('po', 120);
  const instrumentId = f.int('instrumentId');
  let orderId = po ? await orderIdFromPo(po) : null;
  if (!orderId && instrumentId) orderId = (await prisma.accBankInstrument.findUnique({ where: { id: instrumentId }, select: { orderId: true } }))?.orderId ?? null;
  const data = { chargeDate: f.reqDate('chargeDate', 'Date'), bankAccountId: f.int('bankAccountId'), instrumentId, orderId, kind: f.oneOf('kind', CHARGE_KINDS, 'OTHER'), amount: f.reqNum('amount', 'Amount'), gstAmount: f.num('gstAmount', 'GST'), narration: f.str('narration') };
  const r = await prisma.accBankCharge.create({ data: { ...data, createdByName: user.name } });
  await logCreate('acc_bank_charges', r.id, data, user);
}

/**
 * Allocated bank / BG / LC charge rows per order (order profit, WP3 02-12-2026): a row belongs to its own order,
 * else to its instrument's order. Each row keeps its id for the drill-down to /accounts/banking#charge-<id>.
 */
export async function bankChargeRowsByOrder(orderIds?: number[]): Promise<Map<number, BankChargeRow[]>> {
  const out = new Map<number, BankChargeRow[]>();
  if (orderIds && !orderIds.length) return out;
  const insts = await prisma.accBankInstrument.findMany({ where: { deletedAt: null, ...(orderIds ? { orderId: { in: orderIds } } : { orderId: { not: null } }) }, select: { id: true, kind: true, refNo: true, orderId: true } });
  const instBy = new Map(insts.map((i) => [i.id, i]));
  const rows = await prisma.accBankCharge.findMany({
    where: { deletedAt: null, OR: [orderIds ? { orderId: { in: orderIds } } : { orderId: { not: null } }, { orderId: null, instrumentId: { in: insts.map((i) => i.id) } }] },
    orderBy: [{ chargeDate: 'asc' }, { id: 'asc' }],
  });
  const allInst = new Map(instBy);
  const extra = rows.map((r) => r.instrumentId).filter((x): x is number => !!x && !allInst.has(x));
  if (extra.length) for (const i of await prisma.accBankInstrument.findMany({ where: { id: { in: extra } }, select: { id: true, kind: true, refNo: true, orderId: true } })) allInst.set(i.id, i);
  for (const r of rows) {
    const inst = r.instrumentId ? allInst.get(r.instrumentId) : undefined;
    const orderId = r.orderId ?? inst?.orderId ?? null;
    if (!orderId) continue;
    const row: BankChargeRow = { id: r.id, date: ymd(r.chargeDate)!, kind: r.kind, amount: dec(r.amount) ?? 0, narration: r.narration, instrument: inst ? `${inst.kind} ${inst.refNo ?? ''}`.trim() : null };
    out.set(orderId, [...(out.get(orderId) ?? []), row]);
  }
  return out;
}

/** Bank charges per order (for the order's finance view). */
export async function bankChargesForOrder(orderId: number): Promise<number> {
  const insts = await prisma.accBankInstrument.findMany({ where: { orderId, deletedAt: null }, select: { id: true } });
  const agg = await prisma.accBankCharge.aggregate({ _sum: { amount: true }, where: { deletedAt: null, OR: [{ orderId }, { orderId: null, instrumentId: { in: insts.map((i) => i.id) } }] } });
  return dec(agg._sum.amount) ?? 0;
}

// ---- bank reconciliation
export async function importStatement(f: Form, user: AuthUser) {
  const bankAccountId = f.id('bankAccountId', 'Bank account');
  const { rows, errors } = parseStatement(f.req('text', 'Statement rows', 200_000));
  if (!rows.length) throw new UserError(errors[0] ?? 'No rows found.');
  const batch = `${today()}-${Date.now().toString(36)}`;
  await prisma.accBankStatementLine.createMany({ data: rows.map((r) => ({ bankAccountId, txnDate: new Date(`${r.date}T00:00:00Z`), narration: r.narration?.slice(0, 500) ?? null, ref: r.ref?.slice(0, 120) ?? null, debit: r.debit, credit: r.credit, importBatch: batch, createdByName: user.name })) });
  await logEdit('acc_bank_statement_lines', bankAccountId, 'IMPORT', null, { batch, rows: rows.length, errors: errors.length }, user);
  return { rows: rows.length, errors };
}

/** T19 Tally bank payment vouchers (cash left out – it never reaches the bank), one figure per voucher (Puja 06-12-2026). */
async function tallyBankPayments(lo: Date, hi: Date) {
  const rows = await prisma.tlPayment.findMany({ where: { voucherDate: { gte: lo, lte: hi } }, select: { guid: true, voucherDate: true, voucherNo: true, voucherType: true, partyName: true, billRef: true, amount: true, mode: true } }).catch(() => []);
  const by = new Map<string, { key: string; date: string; amount: number; ref: string | null; voucherNo: string | null; party: string | null }>();
  for (const p of rows) {
    if (isCashPayment(p.mode, p.voucherType)) continue;
    const v = by.get(p.guid) ?? { key: `TALLY_PAYMENT:${p.guid}`, date: ymd(p.voucherDate)!, amount: 0, ref: p.billRef ?? p.voucherNo, voucherNo: p.voucherNo, party: p.partyName };
    v.amount += Math.abs(dec(p.amount) ?? 0);
    by.set(p.guid, v);
  }
  return [...by.values()];
}

/** Auto-match unmatched statement lines with Tally receipts (T09) and paid payment-plan lines. */
export async function autoMatch(user: AuthUser) {
  const s = await accSettings();
  const tol = sNum(s, 'BANK_RECON_DATE_TOL_DAYS', 3) ?? 3;
  const lines = await prisma.accBankStatementLine.findMany({ where: { deletedAt: null, status: 'UNMATCHED' } });
  if (!lines.length) return 0;
  const min = new Date(Math.min(...lines.map((l) => l.txnDate.getTime())) - 30 * 86_400_000);
  const [receipts, paid, used, payVch] = await Promise.all([
    prisma.tlReceipt.findMany({ where: { voucherDate: { gte: min }, ...REAL_RECEIPT_LINE }, select: { id: true, voucherDate: true, amount: true, billRef: true, voucherNo: true, partyName: true } }),
    prisma.accPaymentPlanLine.findMany({ where: { deletedAt: null, paidDate: { gte: min }, paidAmount: { not: null } }, select: { id: true, paidDate: true, paidAmount: true, billRef: true, party: true } }),
    prisma.accBankStatementLine.findMany({ where: { deletedAt: null, status: 'MATCHED' }, select: { matchedKind: true, matchedRef: true } }),
    tallyBankPayments(min, new Date(Date.now() + 86_400_000)),
  ]);
  const usePlan = payVch.length === 0;
  const taken = new Set(used.map((u) => `${u.matchedKind}:${u.matchedRef}`));
  const book: BookEntry[] = [
    ...receipts.map((r) => ({ key: `TALLY_RECEIPT:${r.id}`, date: ymd(r.voucherDate)!, amount: dec(r.amount) ?? 0, ref: r.billRef ?? r.voucherNo, label: `${r.partyName ?? ''} ${r.voucherNo ?? ''}` })),
    ...payVch.map((p) => ({ key: p.key, date: p.date, amount: -p.amount, ref: p.ref, label: `${p.party ?? ''} ${p.voucherNo ?? ''}` })),
    ...(usePlan ? paid : []).map((p) => ({ key: `PLAN_PAYMENT:${p.id}`, date: ymd(p.paidDate)!, amount: -(dec(p.paidAmount) ?? 0), ref: p.billRef, label: p.party })),
  ].filter((b) => !taken.has(b.key));
  const matches = matchStatement(lines.map((l) => ({ id: l.id, date: ymd(l.txnDate)!, debit: dec(l.debit), credit: dec(l.credit), ref: l.ref, narration: l.narration })), book, tol);
  for (const m of matches) {
    const [kind, ref] = m.key.split(':');
    await prisma.accBankStatementLine.update({ where: { id: m.lineId }, data: { status: 'MATCHED', matchedKind: kind, matchedRef: ref, remark: m.how === 'REF' ? 'auto: amount + ref' : 'auto: amount + date' } });
    await logEdit('acc_bank_statement_lines', m.lineId, 'status', 'UNMATCHED', { status: 'MATCHED', key: m.key, how: m.how }, user);
  }
  return matches.length;
}

export async function explainLine(f: Form, user: AuthUser) {
  const id = f.id('id');
  const status = f.oneOf('status', ['EXPLAINED', 'UNMATCHED'] as const);
  const remark = status === 'EXPLAINED' ? f.req('remark', 'Remark') : f.str('remark');
  const old = await prisma.accBankStatementLine.findUnique({ where: { id } });
  if (!old) throw new UserError('Line not found.');
  await prisma.accBankStatementLine.update({ where: { id }, data: { status, remark, ...(status === 'UNMATCHED' ? { matchedKind: null, matchedRef: null } : {}) } });
  await logEdit('acc_bank_statement_lines', id, 'status', { status: old.status, remark: old.remark }, { status, remark }, user);
}

export async function statementLines() {
  const rows = await prisma.accBankStatementLine.findMany({ where: { deletedAt: null }, orderBy: [{ txnDate: 'desc' }, { id: 'desc' }], take: 300 });
  return rows.map((r) => ({ id: r.id, bankAccountId: r.bankAccountId, date: ymd(r.txnDate)!, narration: r.narration, ref: r.ref, debit: dec(r.debit), credit: dec(r.credit), status: r.status, matched: r.matchedKind ? `${r.matchedKind} #${r.matchedRef}` : null, remark: r.remark }));
}

/**
 * Bank statement vs bank entries, both ways (Puja 06-12-2026, Accounts tile; read only – nothing is matched or saved):
 * statement lines with no book entry (not matched / explained and no match now), and book entries (Tally receipts T09,
 * payment-plan payments marked paid) dated inside the statement period that no statement line carries.
 */
export async function bankGaps() {
  const s = await accSettings();
  const tol = sNum(s, 'BANK_RECON_DATE_TOL_DAYS', 3) ?? 3;
  const [lines, accounts] = await Promise.all([
    prisma.accBankStatementLine.findMany({ where: { deletedAt: null } }),
    prisma.accBankAccount.findMany({ where: { deletedAt: null }, select: { id: true, name: true, bank: true } }),
  ]);
  const acct = new Map(accounts.map((a) => [a.id, `${a.bank} ${a.name}`.trim()]));
  if (!lines.length) return { loaded: false, paymentsFromTally: false, from: null as string | null, to: null as string | null, stmtOnly: [], bookOnly: [], matched: 0, explained: 0, lines: 0 };
  const from = new Date(Math.min(...lines.map((l) => l.txnDate.getTime())));
  const to = new Date(Math.max(...lines.map((l) => l.txnDate.getTime())));
  const lo = new Date(from.getTime() - tol * 86_400_000);
  const hi = new Date(to.getTime() + tol * 86_400_000);
  const [receipts, paid, payList] = await Promise.all([
    prisma.tlReceipt.findMany({ where: { voucherDate: { gte: lo, lte: hi }, ...REAL_RECEIPT_LINE }, select: { id: true, voucherDate: true, amount: true, billRef: true, voucherNo: true, partyName: true, mode: true } }).catch(() => []),
    prisma.accPaymentPlanLine.findMany({ where: { deletedAt: null, paidDate: { gte: lo, lte: hi }, paidAmount: { not: null } }, select: { id: true, paidDate: true, paidAmount: true, billRef: true, party: true } }),
    tallyBankPayments(lo, hi),
  ]);
  const payVch = payList;
  // Tally payments loaded = they are the books; the payment plan is used only while T19 is not loaded (no double count).
  const usePlan = payVch.length === 0;
  const taken = new Set(lines.filter((l) => l.status === 'MATCHED').map((l) => `${l.matchedKind}:${l.matchedRef}`));
  const book: (BookEntry & { party: string | null; src: string })[] = [
    // Cash receipts never reach the bank.
    ...receipts.filter((r) => !/\bCASH\b/i.test(r.mode ?? '')).map((r) => ({ key: `TALLY_RECEIPT:${r.id}`, date: ymd(r.voucherDate)!, amount: dec(r.amount) ?? 0, ref: r.billRef ?? r.voucherNo, label: `Tally receipt ${r.voucherNo ?? ''}`.trim(), party: r.partyName, src: 'Tally receipt (T09)' })),
    ...payVch.map((p) => ({ key: p.key, date: p.date, amount: -p.amount, ref: p.ref, label: `Tally payment ${p.voucherNo ?? ''}`.trim(), party: p.party, src: 'Tally payment (T19)' })),
    ...(usePlan ? paid : []).map((p) => ({ key: `PLAN_PAYMENT:${p.id}`, date: ymd(p.paidDate)!, amount: -(dec(p.paidAmount) ?? 0), ref: p.billRef, label: `Payment ${p.billRef ?? ''}`.trim(), party: p.party, src: 'Payment plan (paid)' })),
  ];
  const open = lines.filter((l) => l.status === 'UNMATCHED');
  const free = book.filter((b) => !taken.has(b.key));
  const live = matchStatement(open.map((l) => ({ id: l.id, date: ymd(l.txnDate)!, debit: dec(l.debit), credit: dec(l.credit), ref: l.ref, narration: l.narration })), free, tol);
  const liveLines = new Set(live.map((m) => m.lineId));
  const liveKeys = new Set(live.map((m) => m.key));
  const stmtOnly = open
    .filter((l) => !liveLines.has(l.id))
    .map((l) => ({ id: l.id, date: ymd(l.txnDate)!, account: acct.get(l.bankAccountId) ?? `#${l.bankAccountId}`, narration: l.narration, ref: l.ref, amount: (dec(l.credit) ?? 0) - (dec(l.debit) ?? 0) }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  const fromS = ymd(from)!;
  const toS = ymd(to)!;
  const bookOnly = free
    .filter((b) => !liveKeys.has(b.key) && b.date >= fromS && b.date <= toS)
    .map((b) => ({ key: b.key, date: b.date, src: b.src, label: b.label, party: b.party, ref: b.ref, amount: b.amount }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  return { loaded: true, paymentsFromTally: !usePlan, from: fromS, to: toS, stmtOnly, bookOnly, matched: lines.filter((l) => l.status === 'MATCHED').length + live.length, explained: lines.filter((l) => l.status === 'EXPLAINED').length, lines: lines.length };
}
