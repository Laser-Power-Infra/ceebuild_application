import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { Capability } from '@/lib/auth/permissions';
import type { DrillList, DrillRow } from '@/lib/ui/drill';
import { CLIENT_LABEL_SQL, ORDER_STATS, STATUS_SQL } from '@/modules/orders/server/query';
import { ORDER_METRICS } from '@/modules/overview/server/query';
import { CLOSED_STATUSES } from '@/modules/orders/columns';
import { INVOICE_OUTSTANDING } from '@/modules/registers/server/query';
import { getPayablesSummary, getReceivablesSummary } from '@/modules/finance/server/outstanding';
import { allocateTally, matchContext, tallyHref } from '@/modules/finance/server/tally';
import { getFinanceOverview } from '@/modules/finance/server/profit';
import { tallyMoney } from '@/modules/overview/server/moneySource';
import { stockCheckView } from '@/modules/satya/server/stockCheck';
import { STOCK_GROUP_LABEL } from '@/lib/satya/stockCheck';
import { dayReport } from '@/modules/production/server/dailyPlan';
import { CUT_OPS, activeAndPastHolds } from '@/modules/cockpit/server/homeTiles';
import { cockpitData, istToday } from '@/modules/cockpit/server/cockpit';
import { groupActions, homeActions } from '@/lib/cockpit/homeGroups';
import { AWAITING_APPROVAL_DAYS } from '@/lib/fabdrawing/approvalStatus';
import { toBill } from '@/modules/accounts/server/dashboard';
import { MONEY_DRILL_SOURCES } from './moneySources';
import { OPS_DRILL_SOURCES } from './opsSources';

// Drill-down lists behind the tiles (Puja 06-12-2026 tile rule). Each source returns the rows that make up the tile's
// figure (value per row) – the tile and the list read the same rows, so the list total is the tile figure. Where the
// tile computes its figure on its own, `tileFigure` carries it and the list page checks the two (red when they differ).

const sql = Prisma.sql;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const r2 = (n: number) => Math.round(n * 100) / 100;
const monthName = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export interface DrillCtx {
  money: boolean;
  admin: boolean;
  params: Record<string, string | undefined>;
}
export interface DrillSource {
  /** Capability needed to open the list (the tile's own). */
  cap: Capability;
  load: (ctx: DrillCtx) => Promise<DrillList>;
}

const notLoaded = (base: Omit<DrillList, 'rows' | 'notLoaded'>, why: string): DrillList => ({ ...base, rows: [], notLoaded: why });

// ------------------------------------------------------------------ orders

/** Home "Order book": open app orders, MT still to dispatch (BOM weight, else quoted, less dispatched) – same SQL as the tile. */
async function orderBook(ctx: DrillCtx): Promise<DrillList> {
  const where = sql`o.cancel_status IS NULL AND ${STATUS_SQL} NOT IN (${Prisma.join([...CLOSED_STATUSES])})`;
  const [rows, tile] = await Promise.all([
    prisma.$queryRaw<{ id: number; po: string; client: string | null; status: string; due: Date | null; kg: number; rs: number }[]>(sql`SELECT o.id, o.po_number AS po,
        ${CLIENT_LABEL_SQL} AS client, ${STATUS_SQL} AS status, o.delivery_due AS due,
        greatest(coalesce(m.ordered_kg, 0) - coalesce(s.disp_wt, 0), 0)::float AS kg,
        greatest(coalesce(o.total_value, o.contract_value, 0) - coalesce(s.inv_total, 0), 0)::float AS rs
      FROM orders o ${ORDER_STATS} ${ORDER_METRICS}
      WHERE ${where} ORDER BY kg DESC, o.id`),
    prisma
      .$queryRaw<{ mt: number }[]>(sql`SELECT coalesce(sum(greatest(coalesce(m.ordered_kg, 0) - coalesce(s.disp_wt, 0), 0)), 0)::float / 1000 AS mt
        FROM orders o ${ORDER_STATS} ${ORDER_METRICS} WHERE ${where}`)
      .then((r) => r[0]?.mt ?? null)
      .catch(() => null),
  ]);
  const today = istToday();
  return {
    tile: 'Order book',
    filter: 'open orders (not cancelled / closed)',
    unit: 'mt',
    noun: ['order', 'orders'],
    cols: [
      { key: 'po', label: 'PO no' },
      { key: 'client', label: 'Client' },
      { key: 'status', label: 'Stage' },
      { key: 'due', label: 'Delivery due', kind: 'date' },
      { key: 'mt', label: 'Balance MT', kind: 'mt' },
      { key: 'rs', label: 'Unbilled (₹)', kind: 'inr', money: true },
    ],
    rows: rows.map((r) => ({
      href: `/orders/${r.id}`,
      cells: { po: r.po, client: r.client, status: r.status, due: ymd(r.due), mt: r.kg / 1000, rs: ctx.money ? r.rs : null },
      value: r.kg / 1000,
      tone: r.due && ymd(r.due)! < today && r.kg > 0 ? 'red' : null,
    })),
    asOf: today,
    whyZero: 'no open order in the app (every order is cancelled, closed, short-closed or superseded).',
    basis: 'Live app orders: BOM weight (else quoted MT) less dispatched, per order never below 0. Red = past the delivery due date.',
    tileFigure: tile,
    notes: ['“Pending orders as on date” (Orders) also counts legacy (sheet) orders, so its MT can be higher than this tile.'],
  };
}

/** Dispatches dated this calendar month (dispatch register) – Home "Dispatched this month" and Control Tower "MT dispatched this month". */
async function dispatchedMonth(): Promise<DrillList> {
  const rows = await prisma.$queryRaw<{ id: number; order_id: number; po: string; d: Date; invoice_no: string | null; vehicle_no: string | null; kg: number | null; month: Date }[]>(sql`SELECT x.id, x.order_id,
      o.po_number AS po, x.dispatch_date AS d, x.invoice_no, x.vehicle_no, x.wt_kg::float AS kg, date_trunc('month', CURRENT_DATE)::date AS month
    FROM dispatches x JOIN orders o ON o.id = x.order_id
    WHERE x.dispatch_date >= date_trunc('month', CURRENT_DATE) AND x.dispatch_date < date_trunc('month', CURRENT_DATE) + interval '1 month'
    ORDER BY x.dispatch_date DESC, x.id DESC`);
  const month = rows[0] ? ymd(rows[0].month)!.slice(0, 7) : istToday().slice(0, 7);
  return {
    tile: 'Dispatched this month',
    filter: monthName(month),
    unit: 'mt',
    noun: ['dispatch', 'dispatches'],
    cols: [
      { key: 'po', label: 'PO no' },
      { key: 'd', label: 'Date', kind: 'date' },
      { key: 'inv', label: 'Invoice' },
      { key: 'veh', label: 'Vehicle' },
      { key: 'mt', label: 'MT', kind: 'mt' },
    ],
    rows: rows.map((r) => ({ href: `/orders/${r.order_id}?tab=dispatch`, cells: { po: r.po, d: ymd(r.d), inv: r.invoice_no, veh: r.vehicle_no, mt: (r.kg ?? 0) / 1000 }, value: (r.kg ?? 0) / 1000 })),
    asOf: istToday(),
    whyZero: `no dispatch entered in the dispatch register (app) dated in ${monthName(month)} yet.`,
    basis: 'Dispatch register (app), dispatch date in this calendar month; weight as entered on the dispatch.',
  };
}

// ------------------------------------------------------------------ money (Tally first, else app)

/** Receivable / Outstanding: Tally T10 bills (as on its date) – one list for Home "Receivable" and Control Tower "Outstanding". */
async function receivable(ctx: DrillCtx, overdueOnly = false): Promise<DrillList> {
  const byOrder = ctx.params.by === 'order';
  const today = istToday();
  const tile = overdueOnly ? 'Overdue (₹)' : ctx.params.tile === 'outstanding' ? 'Outstanding (₹)' : 'Receivable';
  const rec = await getReceivablesSummary().catch(() => null);
  if (rec?.loaded) {
    const bills = overdueOnly ? rec.rows.filter((r) => r.dueDate && r.dueDate < today) : rec.rows;
    const notes = [
      'Same source as the Control Tower tile and Home “Receivable”: Tally T10 (bills not yet paid) as on its date.',
      'The Control Tower table line counts only the orders listed in the table (open orders) – bills of closed orders and bills not matched to any app order are in this list but not in that line.',
    ];
    if (byOrder) {
      const g = new Map<string, { orderId: number | null; po: string; party: string; amount: number; overdue: number; bills: number }>();
      for (const r of bills) {
        const k = r.orderId ? `o${r.orderId}` : `p${r.party}`;
        const x = g.get(k) ?? { orderId: r.orderId, po: r.poNumber ?? '(order not matched)', party: r.party, amount: 0, overdue: 0, bills: 0 };
        x.amount += r.amount;
        x.overdue += r.overdueDays > 0 ? r.amount : 0;
        x.bills += 1;
        g.set(k, x);
      }
      const rows = [...g.values()].sort((a, b) => b.amount - a.amount);
      return {
        tile,
        filter: overdueOnly ? 'past due date, per order' : 'per order',
        unit: 'inr',
        noun: ['order / party', 'orders / parties'],
        cols: [
          { key: 'po', label: 'PO no' },
          { key: 'party', label: 'Party' },
          { key: 'bills', label: 'Bills', kind: 'num' },
          { key: 'overdue', label: 'Overdue (₹)', kind: 'inr', money: true },
          { key: 'amount', label: overdueOnly ? 'Overdue (₹)' : 'Outstanding (₹)', kind: 'inr', money: true },
        ],
        rows: rows.map((r) => ({
          href: r.orderId ? `/orders/${r.orderId}?tab=billing` : '/accounts/sales-map',
          cells: { po: r.po, party: r.party, bills: r.bills, overdue: r2(r.overdue), amount: r2(r.amount) },
          value: r.amount,
          tone: r.orderId ? null : 'amber',
        })),
        asOf: rec.asOnDate,
        whyZero: overdueOnly ? 'no Tally T10 bill is past its due date.' : 'the Tally T10 receivables report has no bill pending.',
        basis: `Tally T10 receivables as on ${rec.asOnDate}; one row per app order (amber = bill not matched to an app order – map it on Accounts → Tally sales ↔ orders).`,
        tileFigure: overdueOnly ? rec.ageing.overdue : rec.ageing.total,
        notes,
      };
    }
    return {
      tile,
      filter: overdueOnly ? 'bills past due date' : 'bills not yet paid',
      unit: 'inr',
      noun: ['bill', 'bills'],
      cols: [
        { key: 'bill', label: 'Bill' },
        { key: 'party', label: 'Party' },
        { key: 'po', label: 'PO no' },
        { key: 'billDate', label: 'Bill date', kind: 'date' },
        { key: 'due', label: 'Due', kind: 'date' },
        { key: 'od', label: 'Days overdue', kind: 'num' },
        { key: 'amount', label: 'Amount (₹)', kind: 'inr', money: true },
      ],
      rows: bills.map((r): DrillRow => ({
        href: r.href,
        cells: { bill: r.billRef, party: r.party, po: r.poNumber, billDate: r.billDate, due: r.dueDate, od: r.overdueDays > 0 ? r.overdueDays : null, amount: r.amount },
        value: r.amount,
        tone: r.overdueDays > 0 ? 'red' : null,
      })),
      asOf: rec.asOnDate,
      whyZero: overdueOnly ? 'no Tally T10 bill is past its due date.' : 'the Tally T10 receivables report has no bill pending.',
      basis: `Tally T10 receivables as on ${rec.asOnDate} (red = past due date).`,
      tileFigure: overdueOnly ? rec.ageing.overdue : rec.ageing.total,
      notes,
    };
  }
  // Tally T10 not loaded: app invoices less collections and retention (what the tiles show then).
  const inv = await prisma.$queryRaw<{ id: number; invoice_no: string | null; order_id: number | null; po: string | null; party: string | null; d: Date | null; due: Date | null; out: number }[]>(sql`SELECT r.id,
      r.invoice_no, r.order_id, o.po_number AS po, o.client AS party, r.invoice_date AS d, r.due_date AS due, (${INVOICE_OUTSTANDING})::float AS out
    FROM invoices r LEFT JOIN orders o ON o.id = r.order_id
    LEFT JOIN LATERAL (SELECT coalesce(sum(c.amount), 0) AS amt, coalesce(sum(c.retention), 0) AS ret FROM collections c WHERE c.invoice_id = r.id) ic ON TRUE
    WHERE (${INVOICE_OUTSTANDING}) <> 0 ${overdueOnly ? sql`AND r.due_date < CURRENT_DATE` : sql``}
    ORDER BY r.due_date NULLS LAST, r.id`);
  return {
    tile,
    filter: overdueOnly ? 'app invoices past due date' : 'app invoices not fully collected',
    unit: 'inr',
    noun: ['invoice', 'invoices'],
    cols: [
      { key: 'inv', label: 'Invoice' },
      { key: 'po', label: 'PO no' },
      { key: 'party', label: 'Party' },
      { key: 'd', label: 'Invoice date', kind: 'date' },
      { key: 'due', label: 'Due', kind: 'date' },
      { key: 'out', label: 'Outstanding (₹)', kind: 'inr', money: true },
    ],
    rows: inv.map((r) => ({ href: r.order_id ? `/orders/${r.order_id}?tab=billing` : null, cells: { inv: r.invoice_no, po: r.po, party: r.party, d: ymd(r.d), due: ymd(r.due), out: r.out }, value: r.out })),
    asOf: today,
    whyZero: 'no app invoice has a balance (invoice less collections and retention).',
    basis: 'Tally T10 not loaded – app invoices less collections and retention (Billing & Collection).',
  };
}

/** Payables due in the next 7 days (Tally T11) – Home "Payables due this week". */
async function payablesWeek(): Promise<DrillList> {
  const pay = await getPayablesSummary().catch(() => null);
  const base = { tile: 'Payables due this week', filter: 'due today to 7 days ahead', unit: 'inr' as const, noun: ['bill', 'bills'] as [string, string], cols: [], asOf: null, whyZero: '', basis: 'Tally T11 payables' };
  if (!pay?.loaded) return notLoaded(base, 'Tally T11 (payables)');
  return {
    ...base,
    cols: [
      { key: 'bill', label: 'Bill' },
      { key: 'party', label: 'Supplier' },
      { key: 'po', label: 'Order' },
      { key: 'due', label: 'Due', kind: 'date' },
      { key: 'amount', label: 'Amount (₹)', kind: 'inr', money: true },
    ],
    rows: pay.next7.map((r) => ({ href: r.href, cells: { bill: r.billRef, party: r.party, po: r.poNumber, due: r.dueDate, amount: r.amount }, value: r.amount })),
    asOf: pay.asOnDate,
    whyZero: 'no Tally T11 supplier bill falls due in the next 7 days (overdue bills are counted under “overdue”, not here).',
    basis: `Tally T11 payables as on ${pay.asOnDate}: bills with a due date from today to 7 days ahead.`,
    tileFigure: pay.ageing.dueSoon,
  };
}

/** All Tally T11 payables (Accounts dashboard "Payables"). */
async function payablesAll(): Promise<DrillList> {
  const pay = await getPayablesSummary().catch(() => null);
  const base = { tile: 'Payables', filter: 'supplier bills not yet paid', unit: 'inr' as const, noun: ['bill', 'bills'] as [string, string], cols: [], asOf: null, whyZero: '', basis: 'Tally T11 payables' };
  if (!pay?.loaded) return notLoaded(base, 'Tally T11 (payables)');
  const today = istToday();
  return {
    ...base,
    cols: [
      { key: 'bill', label: 'Bill' },
      { key: 'party', label: 'Supplier' },
      { key: 'po', label: 'Order' },
      { key: 'billDate', label: 'Bill date', kind: 'date' },
      { key: 'due', label: 'Due', kind: 'date' },
      { key: 'od', label: 'Days overdue', kind: 'num' },
      { key: 'amount', label: 'Amount (₹)', kind: 'inr', money: true },
    ],
    rows: pay.rows.map((r) => ({ href: r.href, cells: { bill: r.billRef, party: r.party, po: r.poNumber, billDate: r.billDate, due: r.dueDate, od: r.overdueDays > 0 ? r.overdueDays : null, amount: r.amount }, value: r.amount, tone: r.dueDate && r.dueDate < today ? 'red' : null })),
    asOf: pay.asOnDate,
    whyZero: 'the Tally T11 payables report has no bill pending.',
    basis: `Tally T11 payables as on ${pay.asOnDate} (red = past due date).`,
    tileFigure: pay.ageing.total,
  };
}

/** Accounts dashboard "To bill": dispatches without an invoice. */
async function toBillList(): Promise<DrillList> {
  const rows = await toBill();
  return {
    tile: 'To bill (dispatched, no invoice)',
    filter: 'dispatches without an invoice',
    unit: 'count',
    noun: ['dispatch', 'dispatches'],
    cols: [
      { key: 'po', label: 'PO no' },
      { key: 'client', label: 'Client' },
      { key: 'd', label: 'Dispatch date', kind: 'date' },
      { key: 'veh', label: 'Vehicle' },
      { key: 'mt', label: 'MT', kind: 'mt' },
    ],
    rows: rows.map((r) => ({ href: `/orders/${r.orderId}?tab=billing`, cells: { po: r.po, client: r.client, d: r.date, veh: r.vehicleNo, mt: r.wtKg == null ? null : r.wtKg / 1000 }, value: 1 })),
    asOf: istToday(),
    whyZero: 'every dispatch in the dispatch register has an invoice.',
    basis: 'Dispatch register (app): dispatches with no invoice no. and no invoice linked.',
  };
}

/** Tally T01 sales vouchers (Control Tower "Billed"). */
async function billed(): Promise<DrillList> {
  const tally = await tallyMoney().catch(() => null);
  const base = { tile: 'Billed (₹)', unit: 'inr' as const, noun: ['voucher', 'vouchers'] as [string, string] };
  if (!tally) {
    const inv = await prisma.$queryRaw<{ id: number; invoice_no: string | null; order_id: number | null; po: string | null; d: Date | null; amt: number }[]>(sql`SELECT r.id, r.invoice_no,
        r.order_id, o.po_number AS po, r.invoice_date AS d, coalesce(r.total_amount, 0)::float AS amt FROM invoices r LEFT JOIN orders o ON o.id = r.order_id ORDER BY r.invoice_date DESC NULLS LAST, r.id DESC`);
    return {
      ...base,
      filter: 'app invoices (Tally not loaded)',
      noun: ['invoice', 'invoices'],
      cols: [{ key: 'inv', label: 'Invoice' }, { key: 'po', label: 'PO no' }, { key: 'd', label: 'Date', kind: 'date' }, { key: 'amt', label: 'Amount (₹)', kind: 'inr', money: true }],
      rows: inv.map((r) => ({ href: r.order_id ? `/orders/${r.order_id}?tab=billing` : null, cells: { inv: r.invoice_no, po: r.po, d: ymd(r.d), amt: r.amt }, value: r.amt })),
      asOf: istToday(),
      whyZero: 'no invoice entered in Billing & Collection.',
      basis: 'App invoices (Billing & Collection); Tally T01 not loaded.',
    };
  }
  const rows = await prisma.$queryRaw<{ id: bigint; vno: string | null; party: string | null; ref: string | null; d: Date; t: number; mt: number | null }[]>(sql`SELECT min(id) AS id,
      max(voucher_no) AS vno, max(party_name) AS party, max(order_ref) AS ref, min(voucher_date) AS d,
      coalesce(max(voucher_total), sum(coalesce(taxable_value, 0) + coalesce(tax_amount, 0)))::float AS t,
      sum(CASE WHEN upper(coalesce(uom, '')) IN ('KG', 'KGS') THEN qty / 1000 WHEN upper(coalesce(uom, '')) IN ('MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES') THEN qty END)::float AS mt
    FROM tl_sales GROUP BY guid ORDER BY min(voucher_date) DESC, max(voucher_no) DESC`);
  return {
    ...base,
    filter: `Tally sales since ${tally.from ?? '–'}`,
    cols: [
      { key: 'vno', label: 'Voucher' },
      { key: 'd', label: 'Date', kind: 'date' },
      { key: 'party', label: 'Party' },
      { key: 'ref', label: 'Order ref' },
      { key: 'mt', label: 'MT', kind: 'mt' },
      { key: 't', label: 'Amount (₹)', kind: 'inr', money: true },
    ],
    rows: rows.map((r) => ({ href: tallyHref('tl_sales', r.id), cells: { vno: r.vno, d: ymd(r.d), party: r.party, ref: r.ref, mt: r.mt, t: r.t }, value: r.t })),
    asOf: tally.asOn,
    whyZero: 'no Tally T01 sales voucher loaded.',
    basis: `Tally T01 sales vouchers (voucher total), all loaded since ${tally.from ?? '–'}. MT = lines billed in kg / MT (set / no. lines carry no weight).`,
    tileFigure: tally.billed,
  };
}

/** Tally T09 receipts (Control Tower "Collected"; `month` = this month only). */
async function collected(ctx: DrillCtx): Promise<DrillList> {
  const tally = await tallyMoney().catch(() => null);
  if (!tally) {
    const rows = await prisma.$queryRaw<{ id: number; invoice_id: number | null; order_id: number | null; po: string | null; d: Date | null; amt: number }[]>(sql`SELECT c.id, c.invoice_id,
        c.order_id, o.po_number AS po, c.receipt_date AS d, coalesce(c.amount, 0)::float AS amt
      FROM collections c LEFT JOIN orders o ON o.id = c.order_id ORDER BY c.receipt_date DESC NULLS LAST, c.id DESC`);
    return {
      tile: 'Collected (₹)',
      filter: 'app collections (Tally not loaded)',
      unit: 'inr',
      noun: ['collection', 'collections'],
      cols: [{ key: 'po', label: 'PO no' }, { key: 'd', label: 'Date', kind: 'date' }, { key: 'amt', label: 'Amount (₹)', kind: 'inr', money: true }],
      rows: rows.map((r) => ({ href: r.order_id ? `/orders/${r.order_id}?tab=billing` : null, cells: { po: r.po ?? (r.invoice_id ? null : 'On account'), d: ymd(r.d), amt: r.amt }, value: r.amt })),
      asOf: istToday(),
      whyZero: 'no collection entered in Billing & Collection.',
      basis: 'App collections incl. on-account receipts; Tally T09 not loaded.',
    };
  }
  const rows = await prisma.tlReceipt.findMany({ orderBy: [{ voucherDate: 'desc' }, { id: 'desc' }] });
  const amt = (x: { toNumber(): number } | null) => (x ? x.toNumber() : 0);
  return {
    tile: 'Collected (₹)',
    filter: `Tally receipts since ${tally.from ?? '–'}`,
    unit: 'inr',
    noun: ['receipt line', 'receipt lines'],
    cols: [
      { key: 'vno', label: 'Voucher' },
      { key: 'd', label: 'Date', kind: 'date' },
      { key: 'party', label: 'Party' },
      { key: 'bill', label: 'Against bill' },
      { key: 'amt', label: 'Amount (₹)', kind: 'inr', money: true },
    ],
    rows: rows.map((r) => ({ href: tallyHref('tl_receipts', r.id), cells: { vno: r.voucherNo, d: ymd(r.voucherDate), party: r.partyName, bill: r.billRef, amt: amt(r.amount) }, value: amt(r.amount) })),
    asOf: tally.asOn,
    whyZero: 'no Tally T09 receipt loaded.',
    basis: `Tally T09 receipt lines, all loaded since ${tally.from ?? '–'} (not only this month – Home “Collected” is this month only).`,
    tileFigure: tally.collected,
    notes: ctx.params.from === '/overview' ? ['Collected was 0 before 06-12-2026 because the tile read app collections only; it now reads Tally T09, the same source as Billed and Outstanding.'] : undefined,
  };
}

/** Home "Collected (<month>)": Tally T09 receipts of this month allocated to an order (the tile's month figure). */
async function collectedMonth(): Promise<DrillList> {
  const today = istToday();
  const month = today.slice(0, 7);
  const base = { tile: `Collected (${new Date(`${today}T00:00:00Z`).toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' })})`, filter: monthName(month), unit: 'inr' as const, noun: ['receipt', 'receipts'] as [string, string], cols: [], asOf: null, whyZero: '', basis: '' };
  const loaded = await prisma.tlReceipt.count().catch(() => 0);
  if (!loaded) return notLoaded(base, 'Tally T09 (receipts)');
  const [ctxM, orders, fo, all] = await Promise.all([
    matchContext(),
    prisma.order.findMany({ where: { cancelStatus: null, orderType: { not: 'REWORK' } }, select: { id: true, poNumber: true } }),
    getFinanceOverview().catch(() => null),
    prisma.$queryRaw<{ amt: number | null }[]>(sql`SELECT sum(amount)::float AS amt FROM tl_receipts WHERE to_char(voucher_date, 'YYYY-MM') = ${month}`).catch(() => [{ amt: null }]),
  ]);
  const alloc = await allocateTally(ctxM);
  const po = new Map(orders.map((o) => [o.id, o.poNumber]));
  const rows: DrillRow[] = [];
  for (const [orderId, t] of alloc) {
    if (!po.has(orderId)) continue;
    for (const r of t.receipts) if (r.date.startsWith(month)) rows.push({ href: r.href, cells: { po: po.get(orderId) ?? null, ref: r.ref, d: r.date, party: r.party, amt: r.amount }, value: r.amount });
  }
  rows.sort((a, b) => String(b.cells.d).localeCompare(String(a.cells.d)));
  const tileFig = fo ? (fo.trend.find((t) => t.month.startsWith(month))?.collected ?? 0) : null;
  const listed = rows.reduce((s, r) => s + r.value, 0);
  const allMonth = all[0]?.amt ?? 0;
  return {
    ...base,
    cols: [
      { key: 'ref', label: 'Receipt' },
      { key: 'po', label: 'PO no' },
      { key: 'd', label: 'Date', kind: 'date' },
      { key: 'party', label: 'Party' },
      { key: 'amt', label: 'Amount (₹)', kind: 'inr', money: true },
    ],
    rows,
    asOf: ymd((await prisma.tlReceipt.aggregate({ _max: { voucherDate: true } }))._max.voucherDate ?? null),
    whyZero: `no Tally T09 receipt dated in ${monthName(month)} is matched to an order yet (or Tally was last loaded before the first receipt of the month).`,
    basis: 'Tally T09 receipts dated this month, allocated to app orders (not cancelled, not rework); a receipt split over orders shows its share.',
    tileFigure: tileFig,
    notes: Math.abs(allMonth - listed) >= 1 ? [`All Tally receipts this month: ₹${Math.round(allMonth).toLocaleString('en-IN')} – ₹${Math.round(allMonth - listed).toLocaleString('en-IN')} of them is not matched to an order (on account / advance / other parties) and is not in this tile.`] : undefined,
  };
}

// ------------------------------------------------------------------ factory

/** Home "Steel stock": stock check rows less the scrap yard. */
async function steelStock(): Promise<DrillList> {
  const { rows, summary } = await stockCheckView();
  const kept = rows.filter((r) => r.group !== 'SCRAP');
  return {
    tile: 'Steel stock',
    filter: 'store, lots, cut pieces, in process, at job workers (scrap left out)',
    unit: 'mt',
    noun: ['stock line', 'stock lines'],
    cols: [
      { key: 'section', label: 'Section' },
      { key: 'group', label: 'Where' },
      { key: 'len', label: 'Length mm', kind: 'num' },
      { key: 'pcs', label: 'Pcs', kind: 'num' },
      { key: 'onOrder', label: 'On order' },
      { key: 'last', label: 'Last count', kind: 'date' },
      { key: 'mt', label: 'MT', kind: 'mt' },
    ],
    rows: kept.map((r) => ({
      href: r.storeId ? `/receive?home=stock#${encodeURIComponent(r.key)}` : '/receive?home=stock',
      cells: { section: r.section, group: STOCK_GROUP_LABEL[r.group], len: r.lengthMm, pcs: r.pcs, onOrder: r.onOrder, last: r.lastCount, mt: r.kg / 1000 },
      value: r.kg / 1000,
      tone: r.verified || !['STORE', 'ON_ORDER', 'CUT'].includes(r.group) ? null : 'amber',
    })),
    asOf: summary.lastCount,
    whyZero: 'the stock check has no steel line (store, lots, cut pieces, fabrication or at job workers).',
    basis: 'Stock check (Factory → Stock check). Amber = not yet physically counted. Scrap yard is not steel stock and is left out.',
    tileFigure: (summary.totalKg - summary.groups.SCRAP.kg) / 1000,
  };
}

/** Home "Production": today's cutting entries per machine (kg = pieces × BOM unit weight). */
async function productionToday(): Promise<DrillList> {
  const today = istToday();
  const rep = await dayReport({ from: today, to: today });
  const m = rep.machines.filter((x) => CUT_OPS.includes(x.operation));
  return {
    tile: 'Production',
    filter: `cut today (${today.split('-').reverse().join('-')})`,
    unit: 'mt',
    noun: ['machine', 'machines'],
    cols: [
      { key: 'machine', label: 'Machine' },
      { key: 'op', label: 'Operation' },
      { key: 'entries', label: 'Entries', kind: 'num' },
      { key: 'pcs', label: 'Pcs made', kind: 'num' },
      { key: 'plan', label: 'Plan MT', kind: 'mt' },
      { key: 'mt', label: 'Cut MT', kind: 'mt' },
    ],
    rows: m.map((x) => ({
      href: `/production/daily?from=${today}&to=${today}&machine=${encodeURIComponent(x.machineCode)}`,
      cells: { machine: x.machineCode, op: x.operation, entries: x.entries, pcs: x.madePcs, plan: (x.plannedKg ?? 0) / 1000, mt: (x.madeKg ?? 0) / 1000 },
      value: (x.madeKg ?? 0) / 1000,
    })),
    asOf: today,
    whyZero: 'no cropping / shearing / cutting entry today and no released production card for today.',
    basis: 'Production entries of today on cutting machines (cropping / shearing / cutting) vs the released production cards of today.',
  };
}

// ------------------------------------------------------------------ approvals / drawings

/** Home "Approvals waiting": the "Approve" group of Needs you today (same count). */
async function approveList(ctx: DrillCtx): Promise<DrillList> {
  const [data, holds] = await Promise.all([cockpitData({ money: ctx.money, admin: ctx.admin }), activeAndPastHolds()]);
  const acts = homeActions(data.actions, holds, data.today, data.settings.actionAmberDays);
  const items = groupActions(acts).find((g) => g.group === 'Approve')?.items ?? [];
  return {
    tile: 'Approvals waiting',
    filter: 'Approve list of Needs you today',
    unit: 'count',
    noun: ['approval', 'approvals'],
    cols: [
      { key: 'what', label: 'What' },
      { key: 'order', label: 'Order' },
      { key: 'owner', label: 'Owner' },
      { key: 'due', label: 'Due', kind: 'date' },
      { key: 'amt', label: '₹', kind: 'inr', money: true },
      { key: 'detail', label: 'Detail' },
    ],
    rows: items.map((a) => ({ href: a.href, cells: { what: a.action, order: a.order, owner: a.owner, due: a.due, amt: a.amount, detail: a.detail }, value: 1, tone: a.tone === 'red' ? 'red' : a.tone === 'amber' ? 'amber' : null })),
    asOf: data.today,
    whyZero: 'nothing waits for an approval (manual prices, BOM checks, rule breaks, overrides).',
    basis: 'Everything in the “Approve” group on Home (rule breaks from the Approval queue included).',
  };
}

/** Control Tower "Drawings awaiting client approval > N d". */
async function drawingsAwaiting(): Promise<DrillList> {
  const cut = new Date(Date.now() - AWAITING_APPROVAL_DAYS * 86400000);
  const rows = await prisma.drawingFile.findMany({
    where: { kind: 'FOR_APPROVAL', status: 'CURRENT', approvalStatus: 'SUBMITTED', submittedAt: { lt: cut } },
    orderBy: { submittedAt: 'asc' },
    select: { id: true, drawingNo: true, revision: true, orderId: true, submittedAt: true },
  });
  const pos = new Map((await prisma.order.findMany({ where: { id: { in: rows.map((r) => r.orderId).filter((x): x is number => !!x) } }, select: { id: true, poNumber: true } })).map((o) => [o.id, o.poNumber]));
  const today = istToday();
  return {
    tile: `Drawings awaiting client approval > ${AWAITING_APPROVAL_DAYS} d`,
    filter: 'submitted, not approved',
    unit: 'count',
    noun: ['drawing', 'drawings'],
    cols: [
      { key: 'dno', label: 'Drawing' },
      { key: 'po', label: 'PO no' },
      { key: 'sub', label: 'Submitted', kind: 'date' },
      { key: 'days', label: 'Days', kind: 'num' },
    ],
    rows: rows.map((r) => {
      const s = ymd(r.submittedAt);
      return { href: r.orderId ? `/orders/${r.orderId}?tab=drawings` : null, cells: { dno: `${r.drawingNo} R${r.revision}`, po: r.orderId ? (pos.get(r.orderId) ?? null) : null, sub: s, days: s ? Math.round((Date.parse(today) - Date.parse(s)) / 86400000) : null }, value: 1 };
    }),
    asOf: today,
    whyZero: `no drawing sent for client approval is pending for more than ${AWAITING_APPROVAL_DAYS} days.`,
    basis: `Our GA drawings sent to the client for approval (current revision), still not approved ${AWAITING_APPROVAL_DAYS} days after sending.`,
  };
}

export const DRILL_SOURCES: Record<string, DrillSource> = {
  orderbook: { cap: 'overview.view', load: orderBook },
  'dispatched-month': { cap: 'overview.view', load: () => dispatchedMonth() },
  receivable: { cap: 'money.view', load: (c) => receivable(c) },
  overdue: { cap: 'money.view', load: (c) => receivable(c, true) },
  'payables-week': { cap: 'money.view', load: () => payablesWeek() },
  payables: { cap: 'money.view', load: () => payablesAll() },
  'to-bill': { cap: 'billing.view', load: () => toBillList() },
  billed: { cap: 'money.view', load: () => billed() },
  collected: { cap: 'money.view', load: collected },
  'collected-month': { cap: 'money.view', load: () => collectedMonth() },
  'steel-stock': { cap: 'overview.view', load: () => steelStock() },
  'production-today': { cap: 'overview.view', load: () => productionToday() },
  approve: { cap: 'overview.view', load: approveList },
  'drawings-awaiting': { cap: 'overview.view', load: () => drawingsAwaiting() },
  // Money / management / accounts tiles (moneySources.ts).
  ...MONEY_DRILL_SOURCES,
  // Factory / Quality / Sales / Assets / Admin tiles (opsSources.ts).
  ...OPS_DRILL_SOURCES,
};
