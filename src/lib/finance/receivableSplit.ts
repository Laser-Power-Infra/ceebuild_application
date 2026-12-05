/**
 * Receivable split for the Home page (Puja 05-12-2026): "the overdue figures from Laser are also actual but I would
 * prefer all visible separately instead of being shown all together". Every Tally ledger is its own line – each group
 * company ledger (Laser Assam, Laser WB, Laser Jharkhand, Laser Bihar, GMD …) separately under "Group companies
 * (inter-company)", the rest under "Customers" – with a sub-total per side. Pure.
 */

export interface PartyReceivable {
  party: string;
  amount: number;
  overdue: number;
  bills: number;
}

export interface ReceivableSplit {
  group: PartyReceivable[];
  customers: PartyReceivable[];
  groupTotal: { amount: number; overdue: number };
  customerTotal: { amount: number; overdue: number };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = (rows: PartyReceivable[]) => ({ amount: r2(rows.reduce((a, r) => a + r.amount, 0)), overdue: r2(rows.reduce((a, r) => a + r.overdue, 0)) });

/** Each party on its own line, group companies apart; largest overdue first, then largest amount. */
export function splitReceivables(byClient: { client: string; amount: number; overdue: number; bills: number }[], isGroup: (party: string) => boolean): ReceivableSplit {
  const rows = byClient
    .filter((c) => Math.abs(c.amount) > 0.005)
    .map((c) => ({ party: c.client, amount: r2(c.amount), overdue: r2(c.overdue), bills: c.bills }))
    .sort((a, b) => b.overdue - a.overdue || b.amount - a.amount || a.party.localeCompare(b.party));
  const group = rows.filter((r) => isGroup(r.party));
  const customers = rows.filter((r) => !isGroup(r.party));
  return { group, customers, groupTotal: sum(group), customerTotal: sum(customers) };
}
