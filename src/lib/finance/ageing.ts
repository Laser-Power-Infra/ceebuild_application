// Receivables / payables ageing (Puja Agarwal, 01-12-2026). Pure functions.
// Buckets: 0–30, 31–60, 61–90, over 90 days – on days past the bill date (age of the bill);
// "overdue" = days past the due date (due date = bill date + credit days when Tally gives none).

export const AGE_BUCKETS = ['0-30', '31-60', '61-90', '>90'] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number];
/** Default credit terms (CLAUDE.md: Finance 45 days LC / MSME) – used only when neither Tally nor the order gives terms. */
export const DEFAULT_TERMS_DAYS = 45;

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
export const addDaysYmd = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export function bucketOf(ageDays: number): AgeBucket {
  if (ageDays <= 30) return '0-30';
  if (ageDays <= 60) return '31-60';
  if (ageDays <= 90) return '61-90';
  return '>90';
}

/**
 * Due date: Tally's due date, else bill date + credit days (else default terms). A Tally due date on or before the bill
 * date is Tally's default when no credit period was set (Puja 06-12-2026: every bill showed overdue) – not a real due
 * date, so the credit days / default terms are used; 0 credit days = not given.
 */
export function dueDateOf(b: { billDate: string | null; dueDate: string | null; creditDays?: number | null }, defaultDays = DEFAULT_TERMS_DAYS): string | null {
  if (b.dueDate && (defaultDays === 0 || !b.billDate || b.dueDate > b.billDate)) return b.dueDate;
  if (!b.billDate) return b.dueDate;
  if (!b.billDate) return null;
  return addDaysYmd(b.billDate, b.creditDays || defaultDays);
}

/** Days past due (0 when not yet due or no due date). */
export function overdueDays(due: string | null, asOf: string): number {
  if (!due) return 0;
  return Math.max(0, daysBetween(due, asOf));
}

export interface AgeingInput {
  amount: number;
  billDate: string | null;
  dueDate: string | null;
}
export interface AgeingSummary {
  total: number;
  overdue: number;
  buckets: Record<AgeBucket, number>;
  /** Due from today to today + `windowDays` (not yet overdue). */
  dueSoon: number;
}

/** Totals by age bucket (on bill age; a bill with no date counts as > 90), overdue total and due within the window. */
export function ageing(rows: AgeingInput[], asOf: string, windowDays = 7): AgeingSummary {
  const buckets: Record<AgeBucket, number> = { '0-30': 0, '31-60': 0, '61-90': 0, '>90': 0 };
  let total = 0;
  let overdue = 0;
  let dueSoon = 0;
  const end = addDaysYmd(asOf, windowDays);
  for (const r of rows) {
    total += r.amount;
    const age = r.billDate ? daysBetween(r.billDate, asOf) : 9999;
    buckets[bucketOf(age)] += r.amount;
    if (r.dueDate && r.dueDate < asOf) overdue += r.amount;
    else if (r.dueDate && r.dueDate <= end) dueSoon += r.amount;
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return { total: r2(total), overdue: r2(overdue), dueSoon: r2(dueSoon), buckets: { '0-30': r2(buckets['0-30']), '31-60': r2(buckets['31-60']), '61-90': r2(buckets['61-90']), '>90': r2(buckets['>90']) } };
}

/** Payables grouping by party type (vendor master types; Tally ledger group as a hint for unknown parties). */
export const PAYABLE_GROUPS = ['RM_SUPPLIERS', 'GALV_JOBWORK', 'FAB_CONTRACTORS', 'TRANSPORTERS', 'OTHERS'] as const;
export type PayableGroup = (typeof PAYABLE_GROUPS)[number];
export const PAYABLE_GROUP_LABEL: Record<PayableGroup, string> = {
  RM_SUPPLIERS: 'RM suppliers',
  GALV_JOBWORK: 'Galvanizers & job workers',
  FAB_CONTRACTORS: 'Fabrication contractors',
  TRANSPORTERS: 'Transporters',
  OTHERS: 'Others',
};
export function payableGroup(vendorTypes: string[], ledgerGroup?: string | null, partyName?: string | null): PayableGroup {
  const t = new Set(vendorTypes);
  if (t.has('FAB_CONTRACTOR')) return 'FAB_CONTRACTORS';
  if (t.has('GALVANISER') || t.has('JOB_WORKER')) return 'GALV_JOBWORK';
  if (t.has('TRANSPORTER')) return 'TRANSPORTERS';
  if (t.has('RM_SUPPLIER') || t.has('BOUGHT_OUT')) return 'RM_SUPPLIERS';
  const hint = `${ledgerGroup ?? ''} ${partyName ?? ''}`;
  if (/galvan|job\s*work/i.test(hint)) return 'GALV_JOBWORK';
  if (/contractor|labour/i.test(hint)) return 'FAB_CONTRACTORS';
  if (/transport|roadways|logistic|carrier|freight/i.test(hint)) return 'TRANSPORTERS';
  if (/steel|ispat|metal|iron/i.test(hint)) return 'RM_SUPPLIERS';
  return 'OTHERS';
}
