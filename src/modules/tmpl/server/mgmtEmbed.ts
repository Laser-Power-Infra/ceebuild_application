import 'server-only';
import { budgetView } from '@/modules/accounts/server/budget';
import { cashFlowView } from '@/modules/accounts/server/cashflow';
import { leakageSummaryFor } from '@/modules/controls/server/leakage';

/**
 * MGT-01 sections "Budget vs actual · 13-week cash flow · Leakage flags" embedded on the management page
 * (were links only). Read-only summaries from the existing modules; a module that fails shows its reason.
 */

export interface MgmtEmbeds {
  budget: { fy: string; status: string; heads: { head: string; budget: number | null; actual: number | null; source: string }[]; flagged: number } | { error: string };
  cash: { opening: number; minCash: number | null; lowest: { week: number; closing: number } | null; redWeeks: number; alert: string | null; weeks: { index: number; start: string; closing: number; red: boolean }[] } | { error: string };
  leakage: { period: string; total: number; open: number; overdue: number; escalated: number; top: { code: string; count: number; open: number }[] } | { error: string };
}

const err = (e: unknown) => ({ error: (e as Error).message?.slice(0, 200) || 'not available' });

export async function managementEmbeds(month: string): Promise<MgmtEmbeds> {
  const [budget, cash, leakage] = await Promise.all([
    budgetView()
      .then((b) => ({ fy: b.fy, status: b.status, heads: b.grid.map((g) => ({ head: g.head, budget: g.total.budget, actual: g.total.actual, source: g.actualSource })), flagged: b.flagged.length }))
      .catch(err),
    cashFlowView()
      .then((c) => ({ opening: c.result.opening, minCash: c.result.minCash, lowest: c.result.lowest, redWeeks: c.result.redWeeks.length, alert: c.alert, weeks: c.result.weeks.map((w) => ({ index: w.index, start: w.start, closing: w.closing, red: w.red })) }))
      .catch(err),
    leakageSummaryFor(month)
      .then((l) => ({ period: l.period, total: l.total, open: l.open, overdue: l.overdue, escalated: l.escalated, top: l.byCheck.slice(0, 5) }))
      .catch(err),
  ]);
  return { budget, cash, leakage };
}
