import 'server-only';
import { prisma } from '@/lib/prisma';
import type { DrillList, DrillRow } from '@/lib/ui/drill';
import { contribution, lastMonths } from '@/lib/management/kpis';
import { purchaseHead } from '@/lib/finance/profit';
import { byVoucher, contributionHead, fyLabel, fyOfMonth, isOutFilter, outFigure, outFilterLabel, outRows, type OutFilter } from '@/lib/finance/drillParts';
import { floorFor, vaFloorLine } from '@/lib/costing/vaFloor';
import { NOT_P_AND_L, NO_BANK, tallyFlows } from '@/modules/management/server/dashboard';
import { pendingOrders } from '@/modules/cockpit/server/pending';
import { istToday } from '@/modules/cockpit/server/cockpit';
import { listPoProfit } from '@/modules/poIntake/server/poProgress';
import { vaFloorReport } from '@/modules/poIntake/server/vaFloor';
import { getFinanceOverview } from '@/modules/finance/server/profit';
import { getPayablesSummary, getReceivablesSummary } from '@/modules/finance/server/outstanding';
import { allocateTally, matchContext, tallyHref, tallyLoaded } from '@/modules/finance/server/tally';
import { accountsDashboard } from '@/modules/accounts/server/dashboard';
import { bankPosition, instrumentRegister } from '@/modules/accounts/server/banking';
import { cashFlowView } from '@/modules/accounts/server/cashflow';
import { statutoryView } from '@/modules/accounts/server/statutory';
import type { DrillCtx, DrillSource } from './sources';
import type { OutstandingRow } from '@/modules/finance/types';

// Lists behind the MONEY / MANAGEMENT / ACCOUNTS tiles (Puja 06-12-2026 tile rule): Control Tower PO profit, VA vs floor,
// Management review / MIS strip, Accounts dashboard, Money, Finance overview and Outstanding ageing. Each list reads the
// rows the tile adds up (same function), and `tileFigure` carries the tile's own figure so the page checks the two.
// A ratio tile (VA %) opens its parts – the numerator rows – and says so in `basis`.

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const dec = (x: { toNumber(): number } | null | undefined) => (x ? x.toNumber() : 0);
const notLoaded = (base: Omit<DrillList, 'rows' | 'notLoaded'>, why: string): DrillList => ({ ...base, rows: [], notLoaded: why });
const monthStart = (m: string) => new Date(`${m}-01T00:00:00Z`);
const nextMonth = (m: string) => {
  const d = monthStart(m);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
};
const monthName = (ym: string) => monthStart(ym).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const pct1 = (n: number | null) => (n === null ? null : `${n.toFixed(1)}%`);

// ------------------------------------------------------------------ Control Tower – PO profit (Admin) + VA vs floor

const PO_TILES = {
  count: { tile: 'Open POs', unit: 'count' as const },
  poValue: { tile: 'PO value (Rs)', unit: 'inr' as const },
  costToDate: { tile: 'Cost to date (Rs)', unit: 'inr' as const },
  net: { tile: 'Projected net (Rs)', unit: 'inr' as const },
  bad: { tile: 'Loss / below margin', unit: 'count' as const },
};
type PoTile = keyof typeof PO_TILES;

async function poProfit(ctx: DrillCtx): Promise<DrillList> {
  const v: PoTile = (ctx.params.v as PoTile) in PO_TILES ? (ctx.params.v as PoTile) : 'count';
  const t = PO_TILES[v];
  const base = { tile: t.tile, filter: v === 'bad' ? 'open POs in loss or below the minimum VA' : 'open POs (not cancelled / superseded / closed, no rework)', unit: t.unit, noun: ['PO', 'POs'] as [string, string], cols: [], asOf: istToday(), whyZero: '', basis: '' };
  if (!ctx.admin) return notLoaded(base, 'PO profit is Admin only');
  const all = await listPoProfit();
  const rows = v === 'bad' ? all.filter((r) => !r.incomplete && (r.loss || r.belowMinVa)) : all;
  const val = (r: (typeof all)[number]) => (v === 'poValue' ? r.poValue : v === 'costToDate' ? r.costToDate : v === 'net' ? r.net : 1);
  const net = all.reduce((a, r) => a + r.net, 0);
  const costBase = all.reduce((a, r) => a + r.projectedCost + r.projectedInterest, 0);
  return {
    ...base,
    filter: v === 'net' && costBase > 0 ? `${base.filter} · ${((net / costBase) * 100).toFixed(1)}% of projected cost + interest` : base.filter,
    cols: [
      { key: 'po', label: 'PO' },
      { key: 'client', label: 'Client' },
      { key: 'poValue', label: 'PO value (₹)', kind: 'inr', money: true },
      { key: 'cost', label: 'Cost to date (₹)', kind: 'inr', money: true },
      { key: 'net', label: 'Projected net (₹)', kind: 'inr', money: true },
      { key: 'pct', label: 'Net %' },
      { key: 'disp', label: 'Dispatched %', kind: 'num' },
    ],
    rows: rows.map((r): DrillRow => ({
      href: `/orders/${r.orderId}`,
      cells: { po: r.poNumber, client: r.client, poValue: r.poValue, cost: r.costToDate, net: r.net, pct: r.incomplete ? 'no cost basis' : pct1(r.netPct), disp: Math.round(r.dispatchedPct) },
      value: val(r),
      tone: r.loss ? 'red' : r.belowMinVa && !r.incomplete ? 'amber' : null,
    })),
    whyZero: v === 'bad' ? 'no open PO is in loss or below the minimum VA (POs without a cost basis are left out).' : 'no open PO in the app.',
    basis: 'PO progress (Control Tower, Admin): cost to date at actual rates + estimate to complete at today’s Costing Master rates + interest. Red = loss, amber = below the minimum VA.',
    tileFigure: v === 'count' || v === 'bad' ? null : rows.reduce((a, r) => a + val(r), 0),
  };
}

/** Home "VA vs floor – open orders": a value-weighted ratio, so the list is its parts – net (numerator) per counted order. */
async function vaFloor(ctx: DrillCtx): Promise<DrillList> {
  const base = { tile: 'VA vs floor – open orders', filter: 'open orders with a cost basis', unit: 'inr' as const, noun: ['order', 'orders'] as [string, string], cols: [], asOf: istToday(), whyZero: '', basis: '' };
  if (!ctx.admin) return notLoaded(base, 'PO profit is Admin only');
  const r = await vaFloorReport();
  const ok = r.rows.filter((x) => !x.incomplete);
  const cost = ok.reduce((a, x) => a + x.projectedCost + x.projectedInterest, 0);
  return {
    ...base,
    filter: vaFloorLine(r),
    cols: [
      { key: 'po', label: 'PO' },
      { key: 'client', label: 'Client' },
      { key: 'priced', label: 'Priced' },
      { key: 'cost', label: 'Projected cost + interest (₹)', kind: 'inr', money: true },
      { key: 'va', label: 'VA %' },
      { key: 'floor', label: 'Floor' },
      { key: 'net', label: 'Net (₹)', kind: 'inr', money: true },
    ],
    rows: ok
      .slice()
      .sort((a, b) => (a.netPct ?? 0) - (b.netPct ?? 0))
      .map((x): DrillRow => {
        const floor = floorFor(x, r.floors);
        const below = floor !== null && x.netPct !== null && x.netPct < floor;
        return {
          href: `/orders/${x.orderId}`,
          cells: { po: x.poNumber, client: x.client, priced: x.weightBasis ? 'per kg / MT' : 'per set / no.', cost: x.projectedCost + x.projectedInterest, va: pct1(x.netPct), floor: floor === null ? null : `${floor}%`, net: x.net },
          value: x.net,
          tone: below ? 'red' : null,
        };
      }),
    whyZero: `no open order has a cost basis yet (${r.noBasis} open order(s) without BOM / costing / RM booked are left out).`,
    basis: `The tile is a ratio: VA % = total net ÷ total (projected cost + interest)${cost > 0 ? ` = ₹${Math.round(ok.reduce((a, x) => a + x.net, 0)).toLocaleString('en-IN')} ÷ ₹${Math.round(cost).toLocaleString('en-IN')}` : ''}. The list shows its parts: one row per order counted, net (the numerator) adds up to the total. Red = below its floor (per kg / MT = MIN_VA_PCT, per set / no. / m = VA_FLOOR_PCT). ${r.noBasis} order(s) without a cost basis left out.`,
    notes: ['Full page with every open order and the floor rules: Money → VA vs floor (/money/va-floor).'],
  };
}

// ------------------------------------------------------------------ Management review / MIS strip

const MIS_TILES = {
  'sales-mtd': 'Sales MTD',
  'sales-ytd': 'Sales FY to date',
  contribution: 'Contribution',
  ebitda: 'EBITDA',
  net: 'Net profit',
  cash: 'Cash',
  orderbook: 'Order book',
} as const;
type MisTile = keyof typeof MIS_TILES;

async function mis(ctx: DrillCtx): Promise<DrillList> {
  const f: MisTile = (ctx.params.f as MisTile) in MIS_TILES ? (ctx.params.f as MisTile) : 'sales-mtd';
  const today = istToday();
  const month = today.slice(0, 7);
  const base = { tile: MIS_TILES[f], filter: monthName(month), unit: 'inr' as const, noun: ['voucher', 'vouchers'] as [string, string], cols: [], asOf: today, whyZero: '', basis: '' };
  if (f === 'ebitda' || f === 'net') return notLoaded({ ...base, filter: 'month to date', basis: 'Management review / MIS strip' }, NOT_P_AND_L);
  if (f === 'cash') return notLoaded({ ...base, filter: 'bank / cash position', basis: 'Management review / MIS strip. Balances typed in the app are on Accounts → Bank position.' }, NO_BANK);
  if (f === 'orderbook') {
    const book = (await pendingOrders(today)).filter((b) => b.balanceMt > 0);
    const ids = book.map((b) => b.orderId).filter((x): x is number => !!x);
    const vals = new Map((ids.length ? await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, contractValue: true } }) : []).map((o) => [o.id, o.contractValue?.toNumber() ?? null]));
    const disp = await prisma.dispatch.aggregate({ where: { dispatchDate: { gte: monthStart(month), lt: nextMonth(month) } }, _sum: { wtKg: true } });
    const dispMt = dec(disp._sum.wtKg) / 1000;
    const mt = book.reduce((a, b) => a + b.balanceMt, 0);
    return {
      ...base,
      filter: `open orders with a balance${dispMt > 0 ? ` · ${(Math.round((mt / dispMt) * 10) / 10).toLocaleString('en-IN')} months at ${dispMt.toFixed(1)} MT dispatched this month` : ' · months: no dispatch this month yet'}`,
      unit: 'mt',
      noun: ['order', 'orders'],
      cols: [
        { key: 'po', label: 'PO' },
        { key: 'client', label: 'Client' },
        { key: 'src', label: 'Source' },
        { key: 'due', label: 'Due', kind: 'date' },
        { key: 'rs', label: 'Balance value (₹)', kind: 'inr', money: true },
        { key: 'mt', label: 'Balance MT', kind: 'mt' },
      ],
      rows: book
        .slice()
        .sort((a, b) => b.balanceMt - a.balanceMt)
        .map((b): DrillRow => {
          const v = b.orderId ? vals.get(b.orderId) : null;
          return {
            href: b.orderId ? `/orders/${b.orderId}` : '/home/pending-orders',
            cells: { po: b.po, client: b.client, src: b.source, due: b.deliveryDate, rs: ctx.money && v && b.plannedMt > 0 ? (v * b.balanceMt) / b.plannedMt : null, mt: b.balanceMt },
            value: b.balanceMt,
            tone: (b.daysOverdue ?? 0) > 0 ? 'red' : null,
          };
        }),
      whyZero: 'no open order (app or legacy) has a balance to dispatch.',
      basis: 'Pending orders as on today (app + legacy orders; executed = Tally invoices mapped to the order): planned MT less executed, per order. ₹ = contract value × balance ÷ planned (orders with a contract value only). Red = past the delivery date.',
      notes: ['Same basis as Home → Pending orders; Home “Order book” counts app orders only (BOM weight less dispatched), so the two can differ.'],
    };
  }
  const loaded = await tallyLoaded().catch(() => ({}) as Record<string, boolean>);
  const from = f === 'sales-ytd' ? `${fyOfMonth(month)}-04` : month;
  const months = lastMonths(month, 12).filter((m) => m >= from);
  if (f === 'sales-mtd' || f === 'sales-ytd') {
    const b = { ...base, filter: f === 'sales-ytd' ? `${fyLabel(fyOfMonth(month))} to date` : monthName(month), basis: 'Tally T01 sales, taxable value (before GST), voucher date in the period.' };
    if (!loaded.T01) return notLoaded(b, 'Tally T01 (sales)');
    const [lines, flows] = await Promise.all([
      prisma.tlSales.findMany({ where: { voucherDate: { gte: monthStart(from), lt: nextMonth(month) } }, orderBy: [{ voucherDate: 'desc' }, { id: 'desc' }], select: { id: true, guid: true, voucherNo: true, voucherDate: true, partyName: true, orderRef: true, taxableValue: true } }),
      tallyFlows(months),
    ]);
    const v = byVoucher(lines, (l) => l.guid, (l) => dec(l.taxableValue));
    return {
      ...b,
      cols: [
        { key: 'vno', label: 'Voucher' },
        { key: 'd', label: 'Date', kind: 'date' },
        { key: 'party', label: 'Party' },
        { key: 'ref', label: 'Order ref' },
        { key: 'amt', label: 'Taxable value (₹)', kind: 'inr', money: true },
      ],
      rows: v.map((x) => ({ href: tallyHref('tl_sales', x.first.id), cells: { vno: x.first.voucherNo, d: ymd(x.first.voucherDate), party: x.first.partyName, ref: x.first.orderRef, amt: x.amount }, value: x.amount })),
      whyZero: `no Tally sales voucher dated in ${b.filter} is loaded.`,
      tileFigure: months.reduce((a, m) => a + (flows.get(m)?.sales ?? 0), 0),
      notes: ['Control Tower “Billed” is the voucher total incl. GST since the first Tally voucher; this is taxable value for the period only.'],
    };
  }
  // Contribution = sales − RM − job work − freight of the month: the list is its parts (sales +, costs −).
  const b = { ...base, noun: ['line', 'lines'] as [string, string], basis: 'Contribution = Tally sales (T01, taxable) − RM purchase − freight (T05) − job work (T06) of the month. One row per voucher and part; costs are negative.' };
  const miss = ['T01', 'T05', 'T06'].filter((c) => !loaded[c]);
  if (miss.length) return notLoaded(b, `Tally ${miss.join(', ')}`);
  const range = { gte: monthStart(month), lt: nextMonth(month) };
  const [sales, purchase, jobwork, flows] = await Promise.all([
    prisma.tlSales.findMany({ where: { voucherDate: range }, select: { id: true, guid: true, voucherNo: true, voucherDate: true, partyName: true, taxableValue: true } }),
    prisma.tlPurchase.findMany({ where: { voucherDate: range }, select: { id: true, guid: true, voucherNo: true, voucherDate: true, partyName: true, amount: true, ledgerName: true, itemName: true, narration: true } }),
    prisma.tlJobwork.findMany({ where: { voucherDate: range }, select: { id: true, guid: true, voucherNo: true, voucherDate: true, partyName: true, amount: true } }),
    tallyFlows([month]),
  ]);
  const rows: DrillRow[] = [];
  const PART = { SALES: 'Sales', RM: 'RM purchase', FREIGHT: 'Freight', JOBWORK: 'Job work' };
  const push = (part: keyof typeof PART, table: string, x: { first: { id: bigint; voucherNo: string | null; voucherDate: Date; partyName: string | null }; amount: number }) =>
    rows.push({ href: tallyHref(table, x.first.id), cells: { part: PART[part], vno: x.first.voucherNo, d: ymd(x.first.voucherDate), party: x.first.partyName, amt: part === 'SALES' ? x.amount : -x.amount }, value: part === 'SALES' ? x.amount : -x.amount, tone: part === 'SALES' ? null : 'amber' });
  for (const x of byVoucher(sales, (l) => l.guid, (l) => dec(l.taxableValue))) push('SALES', 'tl_sales', x);
  for (const part of ['RM', 'FREIGHT'] as const) for (const x of byVoucher(purchase.filter((p) => contributionHead(purchaseHead(p)) === part), (l) => l.guid, (l) => dec(l.amount))) push(part, 'tl_purchase', x);
  for (const x of byVoucher(jobwork, (l) => l.guid, (l) => dec(l.amount))) push('JOBWORK', 'tl_jobwork', x);
  const m = flows.get(month);
  const tile = contribution(m?.sales ?? 0, [m?.rm ?? 0, m?.jobwork ?? 0, m?.freight ?? 0]);
  const sum = (p: string) => rows.filter((r) => r.cells.part === p).reduce((a, r) => a + r.value, 0);
  return {
    ...b,
    cols: [
      { key: 'part', label: 'Part' },
      { key: 'vno', label: 'Voucher' },
      { key: 'd', label: 'Date', kind: 'date' },
      { key: 'party', label: 'Party' },
      { key: 'amt', label: '₹ (+ sales / − cost)', kind: 'inr', money: true },
    ],
    rows,
    whyZero: `no Tally sales, RM / freight purchase or job-work voucher dated in ${monthName(month)}.`,
    tileFigure: tile,
    notes: [`Sales ₹${Math.round(sum('Sales')).toLocaleString('en-IN')} · RM ₹${Math.round(-sum('RM purchase')).toLocaleString('en-IN')} · freight ₹${Math.round(-sum('Freight')).toLocaleString('en-IN')} · job work ₹${Math.round(-sum('Job work')).toLocaleString('en-IN')}. Other purchases (consumables, testing …) are not a variable cost here.`],
  };
}

// ------------------------------------------------------------------ Accounts dashboard

async function bankList(): Promise<DrillList> {
  const b = await bankPosition();
  const active = b.rows.filter((r) => r.active && r.kind !== 'TERM_LOAN');
  const base = { tile: 'Bank position', filter: 'active accounts (term loans left out)', unit: 'inr' as const, noun: ['account', 'accounts'] as [string, string], cols: [], asOf: b.oldest, whyZero: 'no active bank account is entered.', basis: 'Latest balance typed per account (Accounts → Banking); overdraft / CC balances are negative.' };
  if (b.total === null) return notLoaded(base, 'no bank balance entered yet (Accounts → Banking)');
  return {
    ...base,
    cols: [
      { key: 'name', label: 'Account' },
      { key: 'bank', label: 'Bank' },
      { key: 'kind', label: 'Kind' },
      { key: 'asOf', label: 'As of', kind: 'date' },
      { key: 'headroom', label: 'Headroom (₹)', kind: 'inr', money: true },
      { key: 'bal', label: 'Balance (₹)', kind: 'inr', money: true },
    ],
    rows: active.map((r) => ({ href: '/accounts/banking', cells: { name: r.name, bank: r.bank, kind: r.kind, asOf: r.asOf, headroom: r.headroom ?? null, bal: r.balance }, value: r.balance ?? 0, tone: r.balance === null ? 'amber' : null })),
    tileFigure: b.total,
    notes: ['Amber = no balance entered for the account (counted as 0). The oldest balance date is shown as the data date.'],
  };
}

async function cashRedWeeks(): Promise<DrillList> {
  const v = await cashFlowView('BASE');
  const base = { tile: 'Cash – red weeks (13)', filter: 'weeks closing below the minimum cash', unit: 'count' as const, noun: ['week', 'weeks'] as [string, string], cols: [], asOf: istToday(), whyZero: '', basis: '13-week cash flow (base scenario): a week is red when its closing cash is under the minimum cash line.' };
  if (v.result.minCash === null) return notLoaded(base, 'minimum cash not set (Accounts settings – pending input)');
  const red = v.result.weeks.filter((w) => w.red);
  return {
    ...base,
    cols: [
      { key: 'w', label: 'Week' },
      { key: 'start', label: 'From', kind: 'date' },
      { key: 'in', label: 'In (₹)', kind: 'inr', money: true },
      { key: 'out', label: 'Out (₹)', kind: 'inr', money: true },
      { key: 'close', label: 'Closing (₹)', kind: 'inr', money: true },
      { key: 'gap', label: 'Gap to minimum (₹)', kind: 'inr', money: true },
    ],
    rows: red.map((w) => ({ href: '/accounts/cashflow', cells: { w: `W${w.index}`, start: w.start, in: w.inflow, out: w.outflow, close: w.closing, gap: w.gap }, value: 1, tone: 'red' })),
    whyZero: `no week of the 13 closes under the minimum cash of ₹${Math.round(v.result.minCash).toLocaleString('en-IN')}.`,
    tileFigure: v.result.redWeeks.length,
  };
}

async function instrumentAlerts(): Promise<DrillList> {
  const reg = await instrumentRegister();
  const rows = reg.list.filter((i) => i.open && ['EXPIRED', 'MGMT', 'D30'].includes(i.alert));
  return {
    tile: 'BG / LC / BOE alerts',
    filter: `open instruments expiring / due within ${reg.alertDays} days or expired`,
    unit: 'count',
    noun: ['instrument', 'instruments'],
    cols: [
      { key: 'kind', label: 'Kind' },
      { key: 'ref', label: 'Ref' },
      { key: 'po', label: 'Order' },
      { key: 'bank', label: 'Bank' },
      { key: 'watch', label: 'Expiry / due', kind: 'date' },
      { key: 'alert', label: 'Alert' },
      { key: 'amt', label: 'Amount (₹)', kind: 'inr', money: true },
    ],
    rows: rows.map((i) => ({ href: `/accounts/banking#instruments`, cells: { kind: i.kind, ref: i.refNo, po: i.po, bank: i.bank, watch: i.claimExpiryDate ?? i.expiryDate ?? i.dueDate ?? i.fundDate, alert: i.alert === 'EXPIRED' ? 'Expired' : i.daysLeft === null ? i.alert : `${i.daysLeft} d left`, amt: i.amount }, value: 1, tone: i.alert === 'EXPIRED' || i.alert === 'MGMT' ? 'red' : 'amber' })),
    asOf: istToday(),
    whyZero: `no open BG / LC / BOE expires or falls due within ${reg.alertDays} days.`,
    basis: 'Bank instrument register (Accounts → Banking): open instruments whose expiry (claim expiry, else expiry; BOE / discounting: due / fund date) is within the alert days.',
    notes: [`Follow-ups overdue (in the tile's second line, not in this count): ${reg.list.filter((i) => i.followUpOverdue).length}.`],
  };
}

async function licencesExpired(): Promise<DrillList> {
  const v = await statutoryView();
  const lic = v.licences.filter((l) => l.level === 'EXPIRED').map((l) => ({ href: '/accounts/statutory#licences', cells: { what: l.name, kind: 'Licence', no: l.licenceNo, exp: l.expiryDate, owner: l.owner }, value: 1, tone: 'red' as const }));
  const pol = v.policies.filter((p) => p.level === 'EXPIRED').map((p) => ({ href: '/accounts/statutory#insurance', cells: { what: `${p.kind} insurance`, kind: 'Insurance', no: p.policyNo, exp: p.expiryDate, owner: p.owner }, value: 1, tone: 'red' as const }));
  return {
    tile: 'Licences / insurance expired',
    filter: 'expiry date passed',
    unit: 'count',
    noun: ['item', 'items'],
    cols: [
      { key: 'what', label: 'What' },
      { key: 'kind', label: 'Kind' },
      { key: 'no', label: 'No.' },
      { key: 'exp', label: 'Expired on', kind: 'date' },
      { key: 'owner', label: 'Owner' },
    ],
    rows: [...lic, ...pol],
    asOf: istToday(),
    whyZero: 'no licence or insurance policy on file is past its expiry date.',
    basis: 'Statutory & insurance register (Accounts → Statutory): licences and policies whose expiry date has passed.',
    tileFigure: v.expired.length,
    notes: v.missing.length ? [`Required but not on file (tile’s second line, not in this count): ${v.missing.join(', ')}.`] : undefined,
  };
}

// ------------------------------------------------------------------ Money / Finance

/** Money "Billed (FY)": Tally T01 sales allocated to app orders, dated in this financial year (the tile's trend sum). */
async function billedFy(): Promise<DrillList> {
  const today = istToday();
  const fy = fyOfMonth(today);
  const base = { tile: `Billed (FY ${fy}-${String(fy + 1).slice(2)})`, filter: `${fyLabel(fy)}, sales linked to orders`, unit: 'inr' as const, noun: ['sales line', 'sales lines'] as [string, string], cols: [], asOf: null, whyZero: '', basis: '' };
  const loaded = await prisma.tlSales.count().catch(() => 0);
  if (!loaded) return notLoaded(base, 'Tally T01 (sales)');
  const [ctxM, fo] = await Promise.all([matchContext(), getFinanceOverview()]);
  const alloc = await allocateTally(ctxM);
  const po = new Map(fo.orders.map((o) => [o.orderId, o.poNumber]));
  const rows: DrillRow[] = [];
  for (const [orderId, t] of alloc) {
    if (!po.has(orderId)) continue;
    for (const s of t.sales) if (fyOfMonth(s.date) === fy) rows.push({ href: s.href, cells: { ref: s.ref, po: po.get(orderId) ?? null, d: s.date, party: s.party, amt: s.amount }, value: s.amount });
  }
  rows.sort((a, b) => String(b.cells.d).localeCompare(String(a.cells.d)));
  const all = await prisma.$queryRaw<{ amt: number | null }[]>`SELECT sum(taxable_value)::float AS amt FROM tl_sales WHERE voucher_date >= ${new Date(`${fy}-04-01T00:00:00Z`)}`.catch(() => [{ amt: null }]);
  return {
    ...base,
    cols: [
      { key: 'ref', label: 'Sales voucher' },
      { key: 'po', label: 'PO no' },
      { key: 'd', label: 'Date', kind: 'date' },
      { key: 'party', label: 'Party' },
      { key: 'amt', label: 'Amount (₹)', kind: 'inr', money: true },
    ],
    rows,
    asOf: ymd((await prisma.tlSales.aggregate({ _max: { voucherDate: true } }))._max.voucherDate ?? null),
    whyZero: `no Tally sales voucher dated in ${fyLabel(fy)} is linked to an app order yet.`,
    basis: 'Tally T01 sales lines allocated to app orders (not cancelled, not rework); a voucher split over orders shows its share. Same figures as Finance → Profit.',
    tileFigure: fo.trend.filter((t) => fyOfMonth(t.month) === fy).reduce((a, t) => a + t.billed, 0),
    notes: all[0]?.amt != null ? [`All Tally sales in ${fyLabel(fy)} (taxable value, incl. vouchers not linked to an order): ₹${Math.round(all[0].amt).toLocaleString('en-IN')} – map the rest on Accounts → Tally sales ↔ orders.`] : undefined,
  };
}

const FIN_TILES = {
  poValue: 'PO value (open + closed)',
  billed: 'Billed (Tally T01)',
  collected: 'Collected (Tally T09)',
  profit: 'Earned profit',
  va: 'VA % achieved',
} as const;
type FinTile = keyof typeof FIN_TILES;

/** Finance overview tiles: per-order rows of getFinanceOverview (profit / VA = the orders in the company roll-up). */
async function finOrders(ctx: DrillCtx): Promise<DrillList> {
  const v: FinTile = (ctx.params.v as FinTile) in FIN_TILES ? (ctx.params.v as FinTile) : 'poValue';
  const fo = await getFinanceOverview();
  const base = { tile: FIN_TILES[v], filter: 'orders not cancelled, no rework', unit: 'inr' as const, noun: ['order', 'orders'] as [string, string], cols: [], asOf: fo.asOf, whyZero: '', basis: '' };
  const earned = fo.orders.filter((o) => o.billed !== null && o.costOfDispatched !== null && o.earnedProfit !== null);
  const company = fo.rollups?.company[0] ?? null;
  if ((v === 'billed' || v === 'collected') && fo.orders.some((o) => (v === 'billed' ? o.billed : o.collected) === null)) return notLoaded({ ...base, basis: 'Finance → Profit' }, `Tally ${v === 'billed' ? 'T01 (sales)' : 'T09 (receipts)'}`);
  if ((v === 'profit' || v === 'va') && !company) return notLoaded({ ...base, basis: 'Finance → Profit' }, fo.rollupNote ?? 'no order has earned profit yet');
  const list = v === 'profit' || v === 'va' ? earned : fo.orders;
  const val = (o: (typeof fo.orders)[number]) => (v === 'poValue' ? (o.poValue ?? 0) : v === 'billed' ? (o.billed ?? 0) : v === 'collected' ? (o.collected ?? 0) : (o.earnedProfit ?? 0));
  const rows = list.filter((o) => v === 'profit' || v === 'va' || val(o) !== 0);
  return {
    ...base,
    filter: v === 'va' && company ? `VA ${company.vaPct ?? '–'}% = earned profit ₹${Math.round(company.profit).toLocaleString('en-IN')} ÷ cost ₹${Math.round(company.cost).toLocaleString('en-IN')} · orders with all cost heads known` : v === 'profit' ? 'orders with all cost heads known' : base.filter,
    cols: [
      { key: 'po', label: 'PO' },
      { key: 'client', label: 'Client' },
      { key: 'billed', label: 'Billed (₹)', kind: 'inr', money: true },
      { key: 'cost', label: 'Cost of dispatched (₹)', kind: 'inr', money: true },
      { key: 'va', label: 'VA earned' },
      { key: 'amt', label: v === 'va' ? 'Earned profit (₹)' : `${FIN_TILES[v]} (₹)`, kind: 'inr', money: true },
    ],
    rows: rows.map((o) => ({ href: `/finance/orders/${o.orderId}`, cells: { po: o.poNumber, client: o.client, billed: o.billed, cost: o.costOfDispatched, va: pct1(o.earnedVaPct), amt: val(o) }, value: val(o), tone: v === 'profit' || v === 'va' ? ((o.earnedProfit ?? 0) < 0 ? 'red' : o.earnedVaPct !== null && o.earnedVaPct < fo.minVaPct ? 'amber' : null) : null })),
    whyZero: v === 'poValue' ? 'no order has a PO value.' : v === 'billed' ? 'no Tally sales voucher is linked to an order.' : v === 'collected' ? 'no Tally receipt is linked to an order.' : 'no order has earned profit yet.',
    basis:
      v === 'va'
        ? 'The tile is a ratio (VA % = earned profit ÷ cost of the dispatched quantity, company total). The list shows its parts: earned profit per order (the numerator); the cost column is the denominator.'
        : v === 'profit'
          ? 'Earned profit = billed (T01) − cost of the dispatched quantity, per order whose cost heads are all known (the company roll-up).'
          : 'Finance → Profit: one row per order (not cancelled, not rework), Tally figures allocated to the order.',
    tileFigure: v === 'profit' || v === 'va' ? company!.profit : fo.orders.reduce((a, o) => a + val(o), 0),
    notes: (v === 'profit' || v === 'va') && fo.rollupNote ? [fo.rollupNote] : undefined,
  };
}

/** Outstanding (Tally T10 receivables / T11 payables): total, overdue or one age bucket. */
async function outstanding(ctx: DrillCtx): Promise<DrillList> {
  const pay = ctx.params.side === 'pay';
  const f: OutFilter = isOutFilter(ctx.params.f) ? ctx.params.f : 'total';
  const s = pay ? await getPayablesSummary() : await getReceivablesSummary();
  const tile = f === 'total' ? (pay ? 'Payables – total' : 'Receivables – total') : f === 'overdue' ? 'Overdue' : `${f} days`;
  const base = { tile, filter: outFilterLabel(f), unit: 'inr' as const, noun: ['bill', 'bills'] as [string, string], cols: [], asOf: s.asOnDate, whyZero: '', basis: '' };
  if (!s.loaded) return notLoaded({ ...base, basis: pay ? 'Tally T11 payables' : 'Tally T10 receivables' }, s.note ?? `Tally ${pay ? 'T11' : 'T10'}`);
  const rows = outRows<OutstandingRow>(s.rows, f);
  return {
    ...base,
    cols: [
      { key: 'bill', label: 'Bill' },
      { key: 'party', label: pay ? 'Supplier' : 'Client' },
      { key: 'po', label: 'Order' },
      { key: 'billDate', label: 'Bill date', kind: 'date' },
      { key: 'due', label: 'Due', kind: 'date' },
      { key: 'od', label: 'Days overdue', kind: 'num' },
      { key: 'amount', label: 'Amount (₹)', kind: 'inr', money: true },
    ],
    rows: rows.map((r) => ({ href: r.href, cells: { bill: r.billRef, party: r.party, po: r.poNumber, billDate: r.billDate, due: r.dueDate, od: r.overdueDays > 0 ? r.overdueDays : null, amount: r.amount }, value: r.amount, tone: r.overdueDays > 0 ? 'red' : null })),
    whyZero: `no Tally ${pay ? 'T11' : 'T10'} bill in this group (${outFilterLabel(f)}).`,
    basis: `Tally ${pay ? 'T11 payables' : 'T10 receivables'} as on ${s.asOnDate}: overdue = past the due date (Tally’s, else bill date + credit days); age buckets on days since the bill date. Red = overdue.`,
    tileFigure: outFigure(s.ageing, f),
  };
}

/** Accounts dashboard "Payment plan (this week)": a status of one record – the list is that week's plan (0 or 1 row). */
async function paymentPlan(): Promise<DrillList> {
  const d = await accountsDashboard();
  return {
    tile: 'Payment plan (this week)',
    filter: d.plan === 'NONE' ? 'not made' : d.plan.toLowerCase(),
    unit: 'count',
    noun: ['plan', 'plans'],
    cols: [
      { key: 'w', label: 'Week' },
      { key: 's', label: 'Status' },
    ],
    rows: d.plan === 'NONE' ? [] : [{ href: '/accounts/payments', cells: { w: 'This week', s: d.plan }, value: 1, tone: d.plan === 'APPROVED' ? null : 'amber' }],
    asOf: d.asOf,
    whyZero: 'this week’s payment plan has not been made yet (Accounts → Payments).',
    basis: 'The tile is a status, not a sum: it shows this week’s payment plan record (Accounts → Payments).',
  };
}

export const MONEY_DRILL_SOURCES: Record<string, DrillSource> = {
  'po-profit': { cap: 'money.view', load: poProfit },
  'va-floor': { cap: 'money.view', load: vaFloor },
  mis: { cap: 'management.open', load: mis },
  'bank-position': { cap: 'money.view', load: () => bankList() },
  'cash-red-weeks': { cap: 'money.view', load: () => cashRedWeeks() },
  'instrument-alerts': { cap: 'billing.view', load: () => instrumentAlerts() },
  'licences-expired': { cap: 'billing.view', load: () => licencesExpired() },
  'payment-plan': { cap: 'billing.view', load: () => paymentPlan() },
  'billed-fy': { cap: 'money.view', load: () => billedFy() },
  'fin-orders': { cap: 'money.view', load: finOrders },
  outstanding: { cap: 'money.view', load: outstanding },
};
