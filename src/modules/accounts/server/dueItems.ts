import 'server-only';
import { dueItem, type DueItem } from '@/lib/accounts/registers';
import { reminderToday } from '@/lib/accounts/payablesDetail';
import { getReceivablesSummary } from '@/modules/finance/server/outstanding';
import { accSettings, sText, today } from './common';
import { bankDuesView, payablesDetailView } from './detail';
import { itc04View } from './statChecks';

// Due-date items of the r3 accounts packages for the accountant's Due dates strip and the in-app scheduler job
// "accounts-due-reminders" (auto-send OFF by default): MSME bills from day 40 (amber), stock statement / limit
// renewal, ITC-04 1-year limits, receivable dues in the next 7 days (the -7 follow-up), open bill holds.

export async function r3DueItems(t = today()): Promise<DueItem[]> {
  const [pay, bank, itc, rec] = await Promise.all([payablesDetailView(), bankDuesView(), itc04View(), getReceivablesSummary(t)]);
  const items: DueItem[] = [];
  for (const m of pay.msmeRows)
    if (m.level !== 'OK') items.push({ ...dueItem(m.dueDate, t, { kind: 'MSME', title: `MSME ${m.party} · bill ${m.billRef} (day ${m.day})`, trigger: m.hold ? `On hold (${m.hold}) – settle the hold before day 45` : m.level === 'OVERDUE' ? 'Past 45 days – pay now (interest + 43B(h) disallowance)' : 'Put in this week’s payment plan', href: '/accounts/payments#msme', amount: m.amount }), tone: 'amber' });
  for (const b of bank.items)
    if (!b.submittedOn) items.push(dueItem(b.dueDate, t, { kind: b.kind === 'STOCK_STATEMENT' ? 'STOCK_STATEMENT' : 'LIMIT_RENEWAL', title: b.kind === 'STOCK_STATEMENT' ? `Stock statement ${b.period} · ${b.account}` : `Limit renewal · ${b.account} (${b.bank})`, trigger: b.kind === 'STOCK_STATEMENT' ? 'Prepare from Tally stock + debtors, submit to the bank, upload the copy' : 'Send renewal papers (financials, stock, projections) to the bank', href: '/accounts/banking#submissions' }));
  for (const r of itc.rows)
    if (r.level !== 'OK') items.push(dueItem(r.deadline, t, { kind: 'ITC04', title: `ITC-04 1-year: ${r.party} · ${r.ref} (${r.balance} ${r.unit} out)`, trigger: r.level === 'OVERDUE' ? 'Past 1 year – deemed supply: pay GST with interest or get it back' : 'Get the material back (or invoice it) before the limit', href: '/accounts/statutory-checks#itc04' }));
  for (const r of rec.rows)
    if (r.dueDate && r.dueDate >= t && r.dueDate <= addDaysLocal(t, 7)) items.push(dueItem(r.dueDate, t, { kind: 'RECEIVABLE', title: `Collection ${r.party} · ${r.billRef}${r.poNumber ? ` · ${r.poNumber}` : ''}`, trigger: 'Follow up with the client (7 days before due)', href: '/accounts/receivables', amount: r.amount }));
  for (const h of pay.holds) if (!h.releasedAt) items.push(dueItem(t, t, { kind: 'HOLD', title: `Bill on hold: ${h.party} · ${h.billRef}`, trigger: `Resolve: ${h.reason}`, href: '/accounts/payments#holds', amount: h.amount }));
  return items;
}
const addDaysLocal = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Scheduler job: items due today, 3 days before (ACC_REMINDER_DAYS_BEFORE) or overdue – text for delivery. */
export async function accountsDueReminders() {
  const t = today();
  const s = await accSettings();
  const before = String(sText(s, 'ACC_REMINDER_DAYS_BEFORE') ?? '3,0').split(/[,; ]+/).filter((x) => x.trim() !== '').map(Number).filter((n) => Number.isInteger(n) && n >= 0);
  const all = await r3DueItems(t);
  const due = all.filter((i) => i.kind === 'MSME' || i.kind === 'HOLD' || reminderToday(i.date, t, before.length ? before : [3, 0]));
  const line = (i: DueItem) => `- ${i.overdue ? `OVERDUE ${-i.daysLeft} d` : i.daysLeft === 0 ? 'TODAY' : `in ${i.daysLeft} d (${i.date})`}: ${i.title}${i.amount ? ` – Rs ${Math.round(i.amount).toLocaleString('en-IN')}` : ''} → ${i.trigger}`;
  return {
    date: t,
    count: due.length,
    overdue: due.filter((i) => i.overdue).length,
    rows: due.map((i) => ({ kind: i.kind, date: i.date, title: i.title, trigger: i.trigger, amount: i.amount ?? null, overdue: i.overdue })),
    text: due.length ? [`Accounts due items ${t}: ${due.length} (${due.filter((i) => i.overdue).length} overdue)`, ...due.slice(0, 40).map(line)].join('\n') : '',
  };
}
