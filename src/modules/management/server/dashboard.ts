import 'server-only';
import { prisma } from '@/lib/prisma';
import { contribution, fig, groupProfit, lastMonths, monthEnd, wcDays, wcTrend, type Fig, type MonthFlow, type MonthSnapshot } from '@/lib/management/kpis';
import { misSkeleton, type MisData, type MisSection, type MisTable } from '@/lib/management/mis';
import { purchaseHead } from '@/lib/finance/profit';
import { tallyLoaded } from '@/modules/finance/server/tally';
import { getFinanceOverview } from '@/modules/finance/server/profit';
import { getPayablesSummary, getReceivablesSummary } from '@/modules/finance/server/outstanding';
import { pendingOrders } from '@/modules/cockpit/server/pending';
import { avgDailyOutputKg } from '@/modules/cockpit/server/factory';
import { getCockpitSettings } from '@/modules/cockpit/server/settings';
import { istToday } from '@/modules/cockpit/server/cockpit';
import { growthHome } from '@/modules/growth/server/home';
import { mergeSnapshots } from '@/lib/tmpl/rules';
import { appSnapshots } from '@/modules/tmpl/server/wc';

// Management page + monthly MIS (agreed 01-12-2026, admin users only). Figures come from the
// finance module (Tally tl_* tables) and the app's orders / production data. A figure whose source
// is not loaded or not kept in the app is null + reason ("–"), never estimated. Same builder for the
// live page (month to date) and the locked monthly snapshot.

const r0 = (n: number) => Math.round(n);
export const NOT_P_AND_L = 'Not computed: overheads / salaries are not imported (Tally P&L, payroll excluded by rule)';
export const NO_BANK = 'Not in the app: bank balances are not imported (rule); 13-week cash flow not built yet';
const NO_STOCK_VALUE = 'Stock value not imported (Tally T14 has movements only)';
const NO_HR = 'HR / attendance module not built yet';

const monthOf = (d: Date) => d.toISOString().slice(0, 7);

/** Tally sales / RM / freight / job work per month (MIS strip; also the drill lists behind it). */
export async function tallyFlows(months: string[]) {
  const from = new Date(`${months[0]}-01T00:00:00Z`);
  const [sales, purchase, jobwork] = await Promise.all([
    prisma.tlSales.findMany({ where: { voucherDate: { gte: from } }, select: { voucherDate: true, taxableValue: true } }),
    prisma.tlPurchase.findMany({ where: { voucherDate: { gte: from } }, select: { voucherDate: true, amount: true, ledgerName: true, itemName: true, narration: true } }),
    prisma.tlJobwork.findMany({ where: { voucherDate: { gte: from } }, select: { voucherDate: true, amount: true } }),
  ]);
  const byMonth = new Map<string, { sales: number; rm: number; freight: number; otherPurchase: number; jobwork: number }>();
  const get = (m: string) => {
    let x = byMonth.get(m);
    if (!x) byMonth.set(m, (x = { sales: 0, rm: 0, freight: 0, otherPurchase: 0, jobwork: 0 }));
    return x;
  };
  for (const s of sales) get(monthOf(s.voucherDate)).sales += s.taxableValue?.toNumber() ?? 0;
  for (const p of purchase) {
    const h = purchaseHead(p);
    const a = p.amount?.toNumber() ?? 0;
    const x = get(monthOf(p.voucherDate));
    if (h === 'RM') x.rm += a;
    else if (h === 'FREIGHT_IN' || h === 'FREIGHT_OUT') x.freight += a;
    else x.otherPurchase += a;
  }
  for (const j of jobwork) get(monthOf(j.voucherDate)).jobwork += j.amount?.toNumber() ?? 0;
  return byMonth;
}

async function outstandingSnapshots(): Promise<MonthSnapshot[]> {
  const [rec, pay] = await Promise.all([
    prisma.tlReceivable.groupBy({ by: ['asOnDate'], _sum: { pendingAmount: true } }),
    prisma.tlPayable.groupBy({ by: ['asOnDate'], _sum: { pendingAmount: true } }),
  ]);
  const latest = (xs: { asOnDate: Date; _sum: { pendingAmount: { toNumber(): number } | null } }[]) => {
    const m = new Map<string, { d: Date; v: number }>();
    for (const x of xs) {
      const k = monthOf(x.asOnDate);
      const c = m.get(k);
      if (!c || x.asOnDate > c.d) m.set(k, { d: x.asOnDate, v: x._sum.pendingAmount?.toNumber() ?? 0 });
    }
    return m;
  };
  const r = latest(rec);
  const p = latest(pay);
  const tally = [...new Set([...r.keys(), ...p.keys()])].map((month) => ({ month, receivable: r.get(month)?.v ?? null, payable: p.get(month)?.v ?? null }));
  // Month-end snapshots kept by the app (wc_month_snapshots, job "wc-snapshot") fill months Tally has no as-on for.
  return mergeSnapshots(tally, await appSnapshots());
}

const t = (title: string, head: string[], rows: (string | number | null)[][]): MisTable => ({ title, head, rows: rows.map((r) => r.map((c) => (c === null ? '–' : typeof c === 'number' ? c.toLocaleString('en-IN', { maximumFractionDigits: 1 }) : c))) });

/**
 * Build the 9 MIS sections for `month` (yyyy-mm). Flow figures (sales, purchases) are for the month;
 * stock-type figures (order book, outstanding, risk) are as on the generation date.
 */
export async function buildManagement(month: string): Promise<MisData> {
  const today = istToday();
  const d = misSkeleton(month, new Date().toISOString());
  const sec = (k: MisSection['key']) => d.sections.find((s) => s.key === k)!;
  const months6 = lastMonths(month, 6);
  const warnings: string[] = [];
  const safe = async <T,>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      console.error(`[management] ${label}`, e);
      warnings.push(`${label}: could not be read`);
      return fallback;
    }
  };

  const [loaded, flows, snaps, fin, rec, pay, book, cs, growth, ncrs, lateLd, regs, actions] = await Promise.all([
    safe('Tally status', tallyLoaded, {} as Record<string, boolean>),
    safe('Tally flows', () => tallyFlows(lastMonths(month, 8)), new Map()),
    safe('Outstanding snapshots', outstandingSnapshots, [] as MonthSnapshot[]),
    safe('Finance overview', getFinanceOverview, null),
    safe('Receivables', () => getReceivablesSummary(), null),
    safe('Payables', () => getPayablesSummary(), null),
    safe('Order book', () => pendingOrders(today), []),
    getCockpitSettings(),
    safe('Growth', growthHome, null),
    safe('NCRs', () => prisma.qaNcr.count({ where: { status: 'OPEN' } }), null as number | null),
    safe('LD orders', () => prisma.order.findMany({ where: { cancelStatus: null, ldPenalty: { not: null }, deliveryDue: { lt: new Date(`${today}T00:00:00Z`) } }, select: { id: true, poNumber: true, client: true, deliveryDue: true, ldPenalty: true } }), []),
    safe('Vendor registrations', () => prisma.vendorRegistration.findMany({ where: { deletedAt: null, validTo: { not: null } }, select: { clientName: true, validTo: true, status: true } }), []),
    safe('Review actions', () => prisma.misReviewAction.findMany({ where: { deletedAt: null, status: 'OPEN' }, orderBy: { dueDate: 'asc' } }), []),
  ]);
  const avgKg = await safe('Output', () => avgDailyOutputKg(cs.outputWindowDays), null);
  const dispatchMt = await safe(
    'Dispatches',
    async () => {
      const a = await prisma.dispatch.aggregate({ where: { dispatchDate: { gte: new Date(`${month}-01T00:00:00Z`), lte: new Date(`${monthEnd(month)}T00:00:00Z`) } }, _sum: { wtKg: true } });
      return (a._sum.wtKg?.toNumber() ?? 0) / 1000;
    },
    null as number | null,
  );

  const notLoaded = (codes: string[]) => {
    const miss = codes.filter((c) => !loaded[c]);
    return miss.length ? `Tally ${miss.join(', ')} not loaded` : null;
  };

  // 2. Sales, contribution, profit
  const m = flows.get(month);
  const salesReason = notLoaded(['T01']);
  const sales = salesReason ? null : (m?.sales ?? 0);
  const rm = notLoaded(['T05']) ? null : (m?.rm ?? 0);
  const freight = notLoaded(['T05']) ? null : (m?.freight ?? 0);
  const jw = notLoaded(['T06']) ? null : (m?.jobwork ?? 0);
  const contrib = contribution(sales, [rm, jw, freight]);
  const earned = fin ? fin.orders.filter((o) => o.earnedProfit !== null).reduce((a, o) => a + (o.earnedProfit ?? 0), 0) : null;
  const ytdMonths = lastMonths(month, 12).filter((x) => x >= fyStartMonth(month));
  const ytdSales = salesReason ? null : ytdMonths.reduce((a, x) => a + (flows.get(x)?.sales ?? 0), 0);
  sec('sales').figures.push(
    fig('Sales (T01)', sales === null ? null : r0(sales), 'Rs', salesReason, '/finance/tally?table=tl_sales'),
    fig('Sales FY to date', ytdSales === null ? null : r0(ytdSales), 'Rs', salesReason),
    fig('RM purchase (T05)', rm === null ? null : r0(rm), 'Rs', notLoaded(['T05'])),
    fig('Job work (T06)', jw === null ? null : r0(jw), 'Rs', notLoaded(['T06'])),
    fig('Freight (T05)', freight === null ? null : r0(freight), 'Rs', notLoaded(['T05'])),
    fig('Contribution', contrib, 'Rs', contrib === null ? (notLoaded(['T01', 'T05', 'T06']) ?? 'cost head missing') : 'sales − RM − job work − freight'),
    fig('Contribution %', contrib !== null && sales ? Math.round((contrib / sales) * 1000) / 10 : null, '%', contrib === null ? 'contribution not available' : null),
    fig('EBITDA', null, 'Rs', NOT_P_AND_L),
    fig('Earned profit', earned === null || !fin?.orders.some((o) => o.earnedProfit !== null) ? null : r0(earned), 'Rs', fin?.rollupNote ?? (fin ? null : 'finance module not available'), '/finance'),
    fig('Net profit (books)', null, 'Rs', NOT_P_AND_L),
  );
  const trend = lastMonths(month, 6).map((x) => {
    const f = flows.get(x);
    return [x, salesReason ? null : r0(f?.sales ?? 0), notLoaded(['T05']) ? null : r0(f?.rm ?? 0), notLoaded(['T06']) ? null : r0(f?.jobwork ?? 0)];
  });
  sec('sales').tables.push(t('Last 6 months (Rs)', ['Month', 'Sales', 'RM', 'Job work'], trend));

  // 3. Order book
  const open = book.filter((b) => b.balanceMt > 0);
  const appIds = open.filter((b) => b.orderId).map((b) => b.orderId!);
  const vals = appIds.length ? await prisma.order.findMany({ where: { id: { in: appIds } }, select: { id: true, contractValue: true } }) : [];
  let bookValue = 0;
  let valued = 0;
  for (const b of open) {
    const v = vals.find((x) => x.id === b.orderId)?.contractValue?.toNumber();
    if (v && b.plannedMt > 0) {
      bookValue += (v * b.balanceMt) / b.plannedMt;
      valued++;
    }
  }
  sec('orderbook').figures.push(
    fig('Open orders', open.length, 'count', null, '/home/pending-orders'),
    fig('Order book balance', Math.round(open.reduce((a, b) => a + b.balanceMt, 0) * 10) / 10, 'MT'),
    fig('Order book value (balance)', valued ? r0(bookValue) : null, 'Rs', valued ? `${valued} of ${open.length} orders with a contract value` : 'no open order has a contract value'),
    fig('Overdue orders', open.filter((b) => (b.daysOverdue ?? 0) > 0).length, 'count'),
  );
  sec('orderbook').tables.push(
    t('Largest balances', ['PO', 'Client', 'Balance MT', 'Due', 'Days late'], [...open].sort((a, b) => b.balanceMt - a.balanceMt).slice(0, 15).map((b) => [b.po, b.client, b.balanceMt, b.deliveryDate, b.daysOverdue])),
  );

  // 4. Working capital and cash
  const flowsArr: MonthFlow[] = [...flows.entries()].map(([k, v]) => ({ month: k, sales: v.sales, purchase: v.rm + v.freight + v.otherPurchase + v.jobwork })).sort((a, b) => a.month.localeCompare(b.month));
  const last3 = flowsArr.filter((f) => f.month <= month).slice(-3);
  const recTotal = rec?.loaded ? rec.rows.reduce((a, r) => a + r.amount, 0) : null;
  const payTotal = pay?.loaded ? pay.rows.reduce((a, r) => a + r.amount, 0) : null;
  const debtor = salesReason ? null : wcDays(recTotal, last3.reduce((a, f) => a + f.sales, 0), 90);
  const creditor = notLoaded(['T05']) ? null : wcDays(payTotal, last3.reduce((a, f) => a + f.purchase, 0), 90);
  sec('workingCapital').figures.push(
    fig('Receivables (T10)', recTotal === null ? null : r0(recTotal), 'Rs', rec?.loaded ? `as on ${rec.asOnDate}` : (rec?.note ?? 'Tally T10 not loaded'), '/finance/receivables'),
    fig('Payables (T11)', payTotal === null ? null : r0(payTotal), 'Rs', pay?.loaded ? `as on ${pay.asOnDate}` : (pay?.note ?? 'Tally T11 not loaded'), '/finance/payables'),
    fig('Debtor days', debtor, 'days', debtor === null ? (notLoaded(['T01', 'T10']) ?? 'no sales in the last 3 months') : 'receivables / last 90 days sales'),
    fig('Creditor days', creditor, 'days', creditor === null ? (notLoaded(['T05', 'T11']) ?? 'no purchases in the last 3 months') : 'payables / last 90 days purchase + job work'),
    fig('Inventory days', null, 'days', NO_STOCK_VALUE),
    fig('Cash / bank position', null, 'Rs', NO_BANK),
  );
  const wc = wcTrend(flowsArr, snaps, months6);
  sec('workingCapital').tables.push(t('Working capital days – 6 months', ['Month', 'Debtor days', 'Creditor days', 'Net'], wc.map((w) => [w.month, w.debtorDays, w.creditorDays, w.netDays])));
  if (wc.every((w) => w.debtorDays === null)) sec('workingCapital').notes.push('Trend needs month-end receivable / payable snapshots (T10 / T11; the app stores one per month from the daily "wc-snapshot" job) and T01 / T05 sales / purchase.');

  // 5. Profitability
  if (fin && fin.rollups) {
    const orders = await prisma.order.findMany({ where: { id: { in: fin.orders.map((o) => o.orderId) } }, select: { id: true, state: true } });
    const earnedRows = fin.orders.filter((o) => o.billed !== null && o.costOfDispatched !== null);
    sec('profitability').tables.push(
      t('By order (earned)', ['PO', 'Client', 'Billed', 'Cost', 'Profit', 'VA %'], earnedRows.slice(0, 20).map((o) => [o.poNumber, o.client, r0(o.billed!), r0(o.costOfDispatched!), o.earnedProfit === null ? null : r0(o.earnedProfit), o.earnedVaPct])),
      t('By client', ['Client', 'Revenue', 'Cost', 'Profit', 'VA %', 'Orders'], fin.rollups.client.map((c) => [c.key, r0(c.revenue), r0(c.cost), r0(c.profit), c.vaPct, c.orders])),
      t('By state', ['State', 'Revenue', 'Cost', 'Profit', 'Margin %', 'Orders'], groupProfit(earnedRows.map((o) => ({ key: orders.find((x) => x.id === o.orderId)?.state || 'State missing', revenue: o.billed!, cost: o.costOfDispatched! }))).map((g) => [g.key, g.revenue, g.cost, g.profit, g.marginPct, g.count])),
    );
    sec('profitability').notes.push('By product: – (order lines are not mapped to a product family yet).');
  } else sec('profitability').notes.push(fin?.rollupNote ?? 'No earned profit yet – Tally T01 / cost heads not loaded.');

  // 6. Operations
  sec('operations').figures.push(
    fig('Dispatched in the month (app)', dispatchMt === null ? null : Math.round(dispatchMt * 10) / 10, 'MT', null, '/execution'),
    fig('Average daily cutting output', avgKg, 'kg', avgKg === null ? 'no cutting entries in the window' : `last ${cs.outputWindowDays} days`),
    fig('Orders past delivery date', open.filter((b) => (b.daysOverdue ?? 0) > 0).length, 'count', null, '/home'),
  );

  // 7. Risk
  const regsDue = regs.filter((r) => r.validTo && r.validTo.toISOString().slice(0, 10) <= addDays(today, 30));
  const over90 = rec?.loaded ? rec.rows.filter((r) => r.overdueDays > 90).reduce((a, r) => a + r.amount, 0) : null;
  sec('risk').figures.push(
    fig('Late orders with an LD clause', lateLd.length, 'count'),
    fig('Receivables overdue > 90 days', over90 === null ? null : r0(over90), 'Rs', rec?.loaded ? null : 'Tally T10 not loaded'),
    fig('Open NCRs', ncrs, 'count', ncrs === null ? 'NCR register not readable' : null, '/production/ncr'),
    fig('Vendor registrations expiring ≤ 30 days / expired', regsDue.length, 'count', null, '/growth/registrations'),
  );
  if (lateLd.length) sec('risk').tables.push(t('Late orders with LD', ['PO', 'Client', 'Due', 'LD clause'], lateLd.map((o) => [o.poNumber, o.client, o.deliveryDue?.toISOString().slice(0, 10) ?? null, (o.ldPenalty ?? '').slice(0, 60)])));
  sec('risk').notes.push('Licence / insurance expiries: register not built yet.');

  // 8. Growth
  if (growth) {
    const out = growth.funnel.outside;
    const las = growth.funnel.laser;
    sec('growth').figures.push(
      fig('Enquiries (Laser / outside)', las.enquiries + out.enquiries, 'count', `Laser ${las.enquiries} · outside ${out.enquiries}`, '/costing/enquiries'),
      fig('Quoted', las.quoted + out.quoted, 'count'),
      fig('Converted', las.converted + out.converted, 'count'),
      fig('Outside-Laser share of FY PO value', growth.target.outsideShare.actual, '%', growth.target.outsideShare.target === null ? 'target pending from Puja' : `target ${growth.target.outsideShare.target} %`),
      fig('FY PO MT vs target', growth.target.mt.pct, '%', growth.target.mt.target === null ? 'annual target pending from Puja' : null, '/growth'),
      fig('Lost enquiries this month', growth.lost.thisMonth, 'count', null, '/growth/lost'),
      fig('Prospects (AI / tender, total)', growth.aiProspects.total, 'count', null, '/growth/prospects'),
    );
    if (growth.capacity.windows) sec('growth').tables.push(t('Free capacity to sell', ['Window', 'Capacity MT', 'Booked MT', 'Free MT', 'Utilisation %'], growth.capacity.windows.map((w) => [`${w.days} days`, w.capacityMt, w.bookedMt, w.freeMt, w.utilisationPct])));
  } else sec('growth').notes.push('Growth data not available.');

  // 9. People + review actions
  sec('people').figures.push(fig('Headcount / attendance', null, 'count', NO_HR), fig('Open review actions', actions.length, 'count', null, '/management/mis'));
  if (actions.length) sec('people').tables.push(t('Open review actions', ['Month', 'Action', 'Owner', 'Due'], actions.slice(0, 20).map((a) => [a.month, a.action.slice(0, 80), a.ownerName, a.dueDate?.toISOString().slice(0, 10) ?? null])));

  if (warnings.length) sec('headline').notes.push(...warnings);
  const missing = ['T01', 'T05', 'T06', 'T10', 'T11'].filter((c) => !loaded[c]);
  if (missing.length) sec('headline').notes.push(`Tally ${missing.join(', ')} not loaded – those figures show "–".`);
  return d;
}

function fyStartMonth(month: string) {
  const y = Number(month.slice(0, 4));
  return Number(month.slice(5, 7)) >= 4 ? `${y}-04` : `${y - 1}-04`;
}
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export type { Fig };
