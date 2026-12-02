// Home cockpit – pure rules for the finance, mail-thread, QA, approval-register, outside job-work and
// contractor-compliance items (Puja 01-12-2026 msgs 10-12, wired in after those modules landed on 02-12).
// Client-safe: no server imports.

import { workingDaysBetween } from './forecast';

/** "Profit to date" tile: earned profit (Tally) when any order has it, else the PO-progress estimate. */
export function profitToDate(
  finance: { earnedProfit: number | null }[] | null,
  estimate: { net: number; orders: number } | null,
): { value: number | null; basis: 'earned' | 'estimate' | null; orders: number } {
  const earned = (finance ?? []).filter((r) => r.earnedProfit !== null);
  if (earned.length) return { value: earned.reduce((a, r) => a + (r.earnedProfit ?? 0), 0), basis: 'earned', orders: earned.length };
  if (estimate && estimate.orders > 0) return { value: estimate.net, basis: 'estimate', orders: estimate.orders };
  return { value: null, basis: null, orders: 0 };
}

/** VA % actual of the order board: earned (else projected) VA from the finance module, else the PO-progress estimate. */
export function boardVa(
  fin: { earnedVaPct: number | null; projectedVaPct: number | null } | undefined,
  est: { netPct: number | null; incomplete: boolean } | undefined,
): { value: number | null; source: 'Tally' | 'estimate' | null } {
  const t = fin ? (fin.earnedVaPct ?? fin.projectedVaPct) : null;
  if (t !== null && t !== undefined && Number.isFinite(t)) return { value: t, source: 'Tally' };
  if (est && !est.incomplete && est.netPct !== null) return { value: est.netPct, source: 'estimate' };
  return { value: null, source: null };
}

export interface OverdueGroup {
  key: string;
  orderId: number | null;
  poNumber: string | null;
  party: string;
  amount: number;
  bills: number;
  maxOverdueDays: number;
  /** Earliest due date of the overdue bills. */
  oldestDue: string | null;
}

/** Overdue receivable bills (Tally T10) grouped per order (or per party when not matched to an order). */
export function overdueReceivableGroups(rows: { party: string; orderId: number | null; poNumber: string | null; amount: number; overdueDays: number; dueDate: string | null }[]): OverdueGroup[] {
  const m = new Map<string, OverdueGroup>();
  for (const r of rows) {
    if (r.overdueDays <= 0 || !(r.amount > 0)) continue;
    const key = r.orderId ? `o${r.orderId}` : `p${r.party}`;
    const g = m.get(key) ?? { key, orderId: r.orderId, poNumber: r.poNumber, party: r.party, amount: 0, bills: 0, maxOverdueDays: 0, oldestDue: null };
    g.amount += r.amount;
    g.bills += 1;
    g.maxOverdueDays = Math.max(g.maxOverdueDays, r.overdueDays);
    if (r.dueDate && (!g.oldestDue || r.dueDate < g.oldestDue)) g.oldestDue = r.dueDate;
    m.set(key, g);
  }
  return [...m.values()].sort((a, b) => b.maxOverdueDays - a.maxOverdueDays || b.amount - a.amount);
}

/**
 * QA "TO BE ARRANGED" items that stop the next inspection offer of an order: order-level items and
 * lots holding a mark that is ready to offer (galvanised). Calibration is left out (company-wide, its
 * own action) and so are consignment items (after the offer).
 */
export function qaOfferBlockers(
  flags: { lotType: string; lotLabel: string; code: string; label: string; marks: string[] }[],
  readyMarks: string[],
): { count: number; lots: { lot: string; items: string[] }[] } {
  const ready = new Set(readyMarks.map((m) => m.trim().toUpperCase()));
  const open = flags.filter((f) => f.code !== 'CALIBRATION' && f.lotType !== 'CONSIGNMENT' && (f.lotType === 'ORDER' || f.marks.some((m) => ready.has(m.trim().toUpperCase()))));
  const lots = new Map<string, string[]>();
  for (const f of open) lots.set(f.lotLabel, [...(lots.get(f.lotLabel) ?? []), f.label]);
  return { count: open.length, lots: [...lots.entries()].map(([lot, items]) => ({ lot, items: [...new Set(items)] })) };
}

/** Approval-register entries whose client comments / rejection we still have to answer (latest live revision only). */
export function registerToAnswer<T extends { orderId: number; docType: string; docNo: string; rev: string; status: string; clientComments: string | null }>(entries: T[], revCompare: (a: string, b: string) => number): T[] {
  const latest = new Map<string, T>();
  for (const e of entries) {
    if (e.status === 'Superseded') continue;
    const k = `${e.orderId}|${e.docType}|${e.docNo}`;
    const cur = latest.get(k);
    if (!cur || revCompare(e.rev, cur.rev) > 0) latest.set(k, e);
  }
  return [...latest.values()].filter((e) => e.status === 'Rejected' || (e.status === 'Approved with comments' && !!e.clientComments?.trim()));
}

/** Approval-register follow-up flag: > 3 working days since sending (Sunday off), or the usual rule once followed up. */
export function registerFollowUpFlag(sentOn: string | null, lastFollowUp: string | null, today: string, followupWd: number, limitWd = 3): boolean {
  if (!sentOn) return false;
  if (lastFollowUp && lastFollowUp >= sentOn) return workingDaysBetween(lastFollowUp, today) > followupWd;
  return workingDaysBetween(sentOn, today) > limitWd;
}

/** Latest document per vendor + type that is expired or expiring (an older document renewed later is not flagged). */
export function latestComplianceAlerts<T extends { partyId: number; docType: string; validTo: string | null; status: string }>(docs: T[]): T[] {
  const latest = new Map<string, T>();
  for (const d of docs) {
    const k = `${d.partyId}|${d.docType}`;
    const cur = latest.get(k);
    if (!cur || (d.validTo ?? '') > (cur.validTo ?? '')) latest.set(k, d);
  }
  return [...latest.values()].filter((d) => d.status === 'EXPIRED' || d.status === 'EXPIRING');
}

/** Pick the first e-mail address of a "to" field. */
export const firstEmail = (s: string | null | undefined) => (s ?? '').match(/[^\s,;<>"]+@[^\s,;<>"]+/)?.[0] ?? null;
