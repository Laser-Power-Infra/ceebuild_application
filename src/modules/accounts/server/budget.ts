import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { fyMonths, fyOf } from '@/lib/accounts/dates';
import { BUDGET_HEADS, variance } from '@/lib/accounts/matching';
import { purchaseHead } from '@/lib/finance/profit';
import { tallyLoaded } from '@/modules/finance/server/tally';
import { accSettings, asDate, dec, Form, logEdit, sNum, sText, today, ymd } from './common';

// Annual budget by month / head / segment (versions BUDGET, LE_Q1..LE_Q4 = quarterly latest estimate) vs actual
// from Tally (sales T01 taxable, RM purchase T05, job work T06). Heads without a Tally source show "–".

export const BUDGET_VERSIONS = ['BUDGET', 'LE_Q1', 'LE_Q2', 'LE_Q3', 'LE_Q4'] as const;

export async function budgetView(fyIn?: string | null, versionIn?: string | null) {
  const s = await accSettings();
  const startMonth = sNum(s, 'BUDGET_FY_START_MONTH', 4) ?? 4;
  const fy = fyIn && /^\d{4}(-\d{2})?$/.test(fyIn) ? fyIn : fyOf(today(), startMonth);
  const version = (BUDGET_VERSIONS as readonly string[]).includes(String(versionIn)) ? String(versionIn) : 'BUDGET';
  const months = fyMonths(fy, startMonth);
  const from = asDate(months[0])!;
  const to = new Date(Date.UTC(Number(months[11].slice(0, 4)), Number(months[11].slice(5, 7)), 1));
  const [lines, ver, loaded, sales, purch, jw] = await Promise.all([
    prisma.accBudgetLine.findMany({ where: { fy, version, deletedAt: null } }),
    prisma.accBudgetVersion.findUnique({ where: { fy_version: { fy, version } } }),
    tallyLoaded(),
    prisma.tlSales.findMany({ where: { voucherDate: { gte: from, lt: to } }, select: { voucherDate: true, taxableValue: true, qty: true, uom: true } }),
    prisma.tlPurchase.findMany({ where: { voucherDate: { gte: from, lt: to } }, select: { voucherDate: true, amount: true, ledgerName: true, itemName: true, narration: true } }),
    prisma.tlJobwork.findMany({ where: { voucherDate: { gte: from, lt: to } }, select: { voucherDate: true, amount: true } }),
  ]);
  const actual: Record<string, Record<string, number>> = { SALES: {}, RM: {}, JOBWORK: {} };
  const add = (h: string, d: Date, v: number | null) => {
    if (v === null) return;
    const m = `${ymd(d)!.slice(0, 7)}-01`;
    actual[h][m] = (actual[h][m] ?? 0) + v;
  };
  for (const x of sales) add('SALES', x.voucherDate, dec(x.taxableValue));
  for (const x of purch) if (purchaseHead(x) === 'RM') add('RM', x.voucherDate, dec(x.amount));
  for (const x of jw) add('JOBWORK', x.voucherDate, dec(x.amount));
  const src: Record<string, boolean> = { SALES: loaded.T01, RM: loaded.T05, JOBWORK: loaded.T06 };
  const thr = sNum(s, 'BUDGET_VARIANCE_PCT', 10) ?? 10;
  const segments = [...new Set(lines.map((l) => l.segment))].sort();
  const grid = BUDGET_HEADS.map((head) => {
    const cells = months.map((m) => {
      const ls = lines.filter((l) => l.head === head && ymd(l.month) === m);
      const budget = ls.length ? ls.reduce((a, l) => a + (dec(l.amount) ?? 0), 0) : null;
      const act = head in actual && src[head] ? (actual[head][m] ?? (m <= today() ? 0 : null)) : null;
      return { month: m, budget, actual: act, ...variance(budget, m <= today() ? act : null, thr) };
    });
    const tb = cells.some((c) => c.budget !== null) ? cells.reduce((a, c) => a + (c.budget ?? 0), 0) : null;
    const ta = cells.some((c) => c.actual !== null) ? cells.reduce((a, c) => a + (c.actual ?? 0), 0) : null;
    return { head, cells, total: { budget: tb, actual: ta }, actualSource: head in actual ? (src[head] ? 'Tally' : 'Tally not loaded') : 'no Tally source – enter / review in MIS' };
  });
  return {
    fy, version, months, segments, grid, threshold: thr,
    status: ver?.status ?? 'DRAFT', approvedBy: ver?.approvedByName ?? null, approvedAt: ver?.approvedAt?.toISOString() ?? null,
    approver: sText(s, 'BUDGET_APPROVER'), pending: { period: s.BUDGET_FY_START_MONTH?.pending ?? true, approver: s.BUDGET_APPROVER?.pending ?? true },
    lines: lines.map((l) => ({ id: l.id, month: ymd(l.month)!, head: l.head, segment: l.segment, amount: dec(l.amount), qtyMt: dec(l.qtyMt), remarks: l.remarks })),
    flagged: grid.flatMap((g) => g.cells.filter((c) => c.flagged).map((c) => ({ head: g.head, month: c.month, budget: c.budget, actual: c.actual, pct: c.pct }))),
  };
}

export async function saveBudgetLine(f: Form, user: AuthUser) {
  const fy = f.req('fy', 'FY', 9);
  const version = f.oneOf('version', BUDGET_VERSIONS, 'BUDGET');
  const ver = await prisma.accBudgetVersion.findUnique({ where: { fy_version: { fy, version } } });
  if (ver?.status === 'APPROVED') throw new UserError('This budget version is approved and locked – make a latest estimate (LE) version instead.');
  const month = f.req('month', 'Month', 10);
  if (!/^\d{4}-\d{2}(-01)?$/.test(month)) throw new UserError('Month must be YYYY-MM.');
  const key = { fy, version, month: asDate(`${month.slice(0, 7)}-01`)!, head: f.oneOf('head', BUDGET_HEADS), segment: f.str('segment', 60) ?? '' };
  const data = { amount: f.num('amount', 'Amount'), qtyMt: f.num('qtyMt', 'Qty MT'), remarks: f.str('remarks'), updatedByName: user.name, updatedAt: new Date(), deletedAt: null };
  const old = await prisma.accBudgetLine.findUnique({ where: { fy_version_month_head_segment: key } });
  const r = await prisma.accBudgetLine.upsert({ where: { fy_version_month_head_segment: key }, create: { ...key, ...data }, update: data });
  await logEdit('acc_budget_lines', r.id, 'amount', old ? { amount: dec(old.amount), qtyMt: dec(old.qtyMt) } : 'NONE (New Record)', { ...key, month: month.slice(0, 7), amount: data.amount, qtyMt: data.qtyMt }, user);
}

/** Copy all lines of one version into another (e.g. BUDGET -> LE_Q1) to start a latest estimate. */
export async function copyBudget(f: Form, user: AuthUser) {
  const fy = f.req('fy', 'FY', 9);
  const fromV = f.oneOf('from', BUDGET_VERSIONS);
  const toV = f.oneOf('to', BUDGET_VERSIONS);
  if (fromV === toV) throw new UserError('Pick a different version.');
  const src = await prisma.accBudgetLine.findMany({ where: { fy, version: fromV, deletedAt: null } });
  for (const l of src) {
    const key = { fy, version: toV, month: l.month, head: l.head, segment: l.segment };
    await prisma.accBudgetLine.upsert({ where: { fy_version_month_head_segment: key }, create: { ...key, amount: l.amount, qtyMt: l.qtyMt, remarks: l.remarks, updatedByName: user.name }, update: {} });
  }
  await logEdit('acc_budget_lines', 0, 'COPY', fromV, { fy, to: toV, lines: src.length }, user);
}

/** Approve (lock) a budget version – Admin only (approver pending: Deepakji?). */
export async function approveBudget(f: Form, user: AuthUser) {
  const fy = f.req('fy', 'FY', 9);
  const version = f.oneOf('version', BUDGET_VERSIONS);
  const action = f.oneOf('decision', ['APPROVE', 'REOPEN'] as const);
  const data = action === 'APPROVE' ? { status: 'APPROVED', approvedByName: user.name, approvedAt: new Date() } : { status: 'DRAFT', approvedByName: null, approvedAt: null };
  const r = await prisma.accBudgetVersion.upsert({ where: { fy_version: { fy, version } }, create: { fy, version, ...data }, update: data });
  await logEdit('acc_budget_versions', r.id, 'status', null, { fy, version, ...data }, user);
}
