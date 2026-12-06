import { isAdminRole } from '@/lib/auth/session';
import { hasAnyRole } from '@/lib/auth/session';
// Three-way match (PO <-> GRN <-> bill), maker-checker for the payment plan, bank reconciliation matching,
// budget variance and group (inter-company) price check. Pure; tolerances come from acc_settings.
import { daysBetween } from './dates';

const r2 = (n: number) => Math.round(n * 100) / 100;
const within = (a: number, b: number, tolPct: number) => (b === 0 ? a === 0 : Math.abs(a - b) / Math.abs(b) <= tolPct / 100 + 1e-9);

// ---------------------------------------------------------------- three-way match
export type ThreeWayStatus = 'MATCHED' | 'QTY_MISMATCH' | 'RATE_MISMATCH' | 'BILL_OVER_GRN' | 'NO_GRN' | 'NO_BILL' | 'NO_PO' | 'PART_GRN';
export const THREE_WAY_LABEL: Record<ThreeWayStatus, string> = {
  MATCHED: 'Matched – OK to pay',
  QTY_MISMATCH: 'Billed qty ≠ received qty',
  RATE_MISMATCH: 'Bill rate ≠ PO rate',
  BILL_OVER_GRN: 'Billed more than received',
  NO_GRN: 'Billed, nothing received (GRN missing)',
  NO_BILL: 'Received, bill not booked in Tally',
  NO_PO: 'Bill without PO',
  PART_GRN: 'Part received – bill matches received qty',
};
export const PAYABLE_STATUSES = new Set<ThreeWayStatus>(['MATCHED', 'PART_GRN']);

export interface ThreeWayInput {
  poNo: string | null;
  poQty: number | null;
  poRate: number | null;
  grnQty: number | null;
  billQty: number | null;
  billAmount: number | null;
}
export function threeWay(x: ThreeWayInput, tol: { qtyPct: number; ratePct: number }): { status: ThreeWayStatus; billRate: number | null; note: string } {
  const billRate = x.billQty && x.billAmount !== null ? r2(x.billAmount / x.billQty) : null;
  if (!x.poNo) return { status: 'NO_PO', billRate, note: 'No PO reference on the bill' };
  const grn = x.grnQty ?? 0;
  const billed = x.billQty ?? 0;
  if (!billed && !x.billAmount) return grn > 0 ? { status: 'NO_BILL', billRate, note: `GRN ${grn} not billed` } : { status: 'NO_GRN', billRate, note: 'Nothing received or billed yet' };
  if (grn <= 0) return { status: 'NO_GRN', billRate, note: `Bill qty ${billed} with no GRN` };
  if (billed > grn && !within(billed, grn, tol.qtyPct)) return { status: 'BILL_OVER_GRN', billRate, note: `Billed ${billed} > received ${grn}` };
  if (!within(billed, grn, tol.qtyPct)) return { status: 'QTY_MISMATCH', billRate, note: `Billed ${billed} vs received ${grn}` };
  if (x.poRate !== null && billRate !== null && !within(billRate, x.poRate, tol.ratePct)) return { status: 'RATE_MISMATCH', billRate, note: `Bill rate ${billRate} vs PO ${x.poRate}` };
  if (x.poQty !== null && grn < x.poQty && !within(grn, x.poQty, tol.qtyPct)) return { status: 'PART_GRN', billRate, note: `Received ${grn} of ${x.poQty}` };
  return { status: 'MATCHED', billRate, note: 'PO, GRN and bill agree' };
}

// ---------------------------------------------------------------- payment plan maker-checker
export type PlanStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
/** Who may do what with a weekly payment plan. Checker = Admin (Puja) and never the preparer. */
export function planCan(action: 'edit' | 'submit' | 'approve' | 'reopen' | 'markPaid', plan: { status: PlanStatus; preparedById: number | null }, user: { id: number; role: string }): string | null {
  const editor = hasAnyRole(user.role, ['Admin', 'User', 'Accounts']);
  switch (action) {
    case 'edit':
    case 'submit':
      if (!editor) return 'Your account cannot change the payment plan.';
      return plan.status === 'DRAFT' || plan.status === 'REJECTED' ? null : `The plan is ${plan.status.toLowerCase()} – reopen it first.`;
    case 'approve':
      if (!isAdminRole(user.role)) return 'Only Puja (Admin) approves the payment plan.';
      if (plan.status !== 'SUBMITTED') return 'Only a submitted plan can be approved or rejected.';
      if (plan.preparedById !== null && plan.preparedById === user.id) return 'Maker-checker: the preparer cannot approve their own plan.';
      return null;
    case 'reopen':
      if (!editor) return 'Your account cannot change the payment plan.';
      return plan.status === 'SUBMITTED' || plan.status === 'REJECTED' ? null : 'Only a submitted / rejected plan can be reopened.';
    case 'markPaid':
      if (!editor) return 'Your account cannot change the payment plan.';
      return plan.status === 'APPROVED' ? null : 'Payments are recorded only against an approved plan.';
  }
}

// ---------------------------------------------------------------- bank reconciliation
export interface StatementLine {
  id: number;
  date: string;
  debit: number | null;
  credit: number | null;
  ref: string | null;
  narration: string | null;
}
export interface BookEntry {
  key: string;
  date: string;
  amount: number; // + receipt, − payment
  ref: string | null;
  label: string;
}
const norm = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Match statement lines to book entries (Tally receipts, paid plan lines): same amount, date within tolerance; ref match wins. One-to-one. */
export function matchStatement(lines: StatementLine[], book: BookEntry[], dateTolDays: number): { lineId: number; key: string; how: 'REF' | 'AMOUNT_DATE' }[] {
  const used = new Set<string>();
  const out: { lineId: number; key: string; how: 'REF' | 'AMOUNT_DATE' }[] = [];
  for (const l of lines) {
    const amt = r2((l.credit ?? 0) - (l.debit ?? 0));
    if (!amt) continue;
    const cands = book.filter((b) => !used.has(b.key) && r2(b.amount) === amt && Math.abs(daysBetween(b.date, l.date)) <= dateTolDays);
    if (!cands.length) continue;
    const ln = norm(`${l.ref ?? ''} ${l.narration ?? ''}`);
    const byRef = cands.find((b) => b.ref && norm(b.ref).length >= 4 && ln.includes(norm(b.ref)));
    const pick = byRef ?? cands.sort((a, b) => Math.abs(daysBetween(a.date, l.date)) - Math.abs(daysBetween(b.date, l.date)))[0];
    used.add(pick.key);
    out.push({ lineId: l.id, key: pick.key, how: byRef ? 'REF' : 'AMOUNT_DATE' });
  }
  return out;
}

/** Parse pasted statement rows: date, narration, ref, debit, credit (CSV or tab). Dates dd-mm-yyyy / dd/mm/yyyy / yyyy-mm-dd. */
export function parseStatement(text: string): { rows: Omit<StatementLine, 'id'>[]; errors: string[] } {
  const rows: Omit<StatementLine, 'id'>[] = [];
  const errors: string[] = [];
  const toDate = (s: string) => {
    const t = s.trim();
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
    if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return null;
  };
  const num = (s: string | undefined) => {
    const v = Number(String(s ?? '').replace(/[,\s₹]/g, ''));
    return String(s ?? '').trim() === '' || !Number.isFinite(v) ? null : v;
  };
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const c = line.includes('\t') ? line.split('\t') : line.split(',');
    const date = toDate(c[0] ?? '');
    if (!date) {
      if (i > 0) errors.push(`Line ${i + 1}: date "${c[0]}" not understood`);
      return;
    }
    const debit = num(c[3]);
    const credit = num(c[4]);
    if (debit === null && credit === null) {
      errors.push(`Line ${i + 1}: no debit / credit`);
      return;
    }
    rows.push({ date, narration: (c[1] ?? '').trim() || null, ref: (c[2] ?? '').trim() || null, debit, credit });
  });
  return { rows, errors };
}

// ---------------------------------------------------------------- budget
export const BUDGET_HEADS = ['SALES', 'RM', 'CONVERSION', 'JOBWORK', 'OVERHEAD', 'CAPEX'] as const;
export const BUDGET_HEAD_LABEL: Record<string, string> = { SALES: 'Sales', RM: 'RM purchase', CONVERSION: 'Conversion (labour, power, consumables)', JOBWORK: 'Galvanising / job work', OVERHEAD: 'Overheads', CAPEX: 'Capex' };
/** Variance of actual vs budget: flagged when |variance| > threshold %. Missing actual = not flagged. */
export function variance(budget: number | null, actual: number | null, thresholdPct: number): { diff: number | null; pct: number | null; flagged: boolean } {
  if (budget === null || actual === null) return { diff: null, pct: null, flagged: false };
  const diff = r2(actual - budget);
  const pct = budget === 0 ? null : r2((diff / Math.abs(budget)) * 100);
  return { diff, pct, flagged: pct !== null && Math.abs(pct) > thresholdPct };
}

// ---------------------------------------------------------------- inter-company
export type GroupPriceResult = 'OK' | 'BELOW_MIN_VA' | 'BELOW_BASIS' | 'NO_COST';
/** Group price check: VA % on cost must reach the minimum; when a basis rate is agreed the price must not be below it. */
export function groupPriceCheck(x: { rate: number; cost: number | null; basisRate: number | null; minVaPct: number }, tolPct = 0): { result: GroupPriceResult; vaPct: number | null; note: string } {
  const vaPct = x.cost && x.cost > 0 ? r2(((x.rate - x.cost) / x.cost) * 100) : null;
  if (x.basisRate !== null && x.rate < x.basisRate * (1 - tolPct / 100)) return { result: 'BELOW_BASIS', vaPct, note: `Rate ${x.rate} below agreed basis ${x.basisRate}` };
  if (vaPct === null) return { result: 'NO_COST', vaPct, note: 'Cost not given – VA cannot be checked' };
  if (vaPct < x.minVaPct) return { result: 'BELOW_MIN_VA', vaPct, note: `VA ${vaPct} % below minimum ${x.minVaPct} %` };
  return { result: 'OK', vaPct, note: `VA ${vaPct} %` };
}
/** Monthly group ledger reconciliation: app vs Tally (our books) and Tally vs their confirmation (both ways). */
export function groupReconDiffs(x: { app: number | null; tally: number | null; theirs: number | null }) {
  const d = (a: number | null, b: number | null) => (a === null || b === null ? null : r2(a - b));
  const appVsTally = d(x.app, x.tally);
  // Their books show our balance with the opposite sign (receivable for us = payable for them).
  const tallyVsTheirs = x.tally === null || x.theirs === null ? null : r2(x.tally + x.theirs);
  return { appVsTally, tallyVsTheirs, matched: appVsTally === 0 && tallyVsTheirs === 0 };
}
/** Does a party name belong to a group company (by its name / comma-separated aliases)? */
export function groupCompanyOf<T extends { name: string; aliases: string | null }>(party: string | null | undefined, companies: T[]): T | null {
  const p = norm(party);
  if (!p) return null;
  for (const c of companies) {
    const keys = [c.name, ...String(c.aliases ?? '').split(',')].map(norm).filter((k) => k.length >= 3);
    if (keys.some((k) => p.includes(k))) return c;
  }
  return null;
}
