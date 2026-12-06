import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { fetchFacet, fetchPage, plain, type TableSpec } from '@/lib/serverTable';
import type { TablePage, TableQuery } from '@/components/data-table/types';
import { getPlanSettings } from '@/modules/settings/server';
import { CLIENT_LABEL_SQL, ORDER_STATS, OUTSTANDING_SQL, STATUS_SQL } from '@/modules/orders/server/query';
import { CLOSED_STATUSES, ORDER_STATUSES } from '@/modules/orders/columns';
import { orderBottlenecks } from '@/modules/production/server/bottleneck';
import { AGEING_SQL, INVOICE_OUTSTANDING } from '@/modules/registers/server/query';
import { tallyMoney } from './moneySource';
import { flagCountsSql, listFlags } from './flags';
import { AWAITING_APPROVAL_DAYS } from '@/lib/fabdrawing/approvalStatus';
import type { AgeingBucket, OrderSummary, OverviewMeta, OverviewRow, OverviewStats, Pipeline, StateSummaryRow } from '../types';

const sql = Prisma.sql;

const LATEST_UPLOAD = sql`(SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = o.id)`;
/** BOM unit weight (kg/piece) of a mark in the order's current BOM. */
const unitWt = (mark: Prisma.Sql) => sql`(SELECT sum(p.total_wt_kg) / nullif(sum(p.total_qty), 0) FROM bom_pieces p
  WHERE p.upload_id = ${LATEST_UPLOAD} AND upper(p.mark_no) = upper(${mark}))`;

/**
 * Weight pipeline per order, as lateral `m` (needs ORDER_STATS `s` before it):
 *  ordered = current BOM weight, or quoted MT when there is no BOM yet;
 *  cut = cutting entries (CROPPING / SHEARING) x the mark's BOM unit weight;
 *  galvanised = galvanised weight of IN challans (pieces x unit weight where the weight is blank);
 *  inspected = weight cleared at client inspection/MC; dispatched = dispatch weight.
 */
export const ORDER_METRICS = sql`LEFT JOIN LATERAL (
  SELECT
    coalesce(nullif(s.bom_wt, 0), s.quoted_mt * 1000) AS ordered_kg,
    (SELECT sum(pe.pieces * ${unitWt(sql`pe.mark_no`)}) FROM production_entries pe
       WHERE pe.order_id = o.id AND pe.operation IN ('CROPPING', 'SHEARING')) AS cut_kg,
    (SELECT sum(coalesce(g.galv_wt_kg,
        (SELECT sum(l.pieces * ${unitWt(sql`l.mark_no`)}) FROM galv_challan_lines l WHERE l.challan_id = g.id)))
       FROM galv_challans g WHERE g.order_id = o.id AND g.direction = 'IN') AS galv_kg,
    (SELECT sum(i.wt_cleared_kg) FROM inspections i WHERE i.order_id = o.id) AS insp_kg
) m ON TRUE`;

const r3 = (e: Prisma.Sql) => ({ text: sql`round((${e})::numeric, 3)::text`, raw: sql`round((${e})::numeric, 3)::float`, kind: 'number' as const, searchable: false });
const r0 = (e: Prisma.Sql) => ({ text: sql`round((${e})::numeric, 0)::text`, raw: sql`round((${e})::numeric, 2)::float`, kind: 'number' as const, searchable: false });

async function overviewSpec(): Promise<TableSpec> {
  const cfg = await getPlanSettings();
  return {
    from: sql`orders o JOIN "docket-party-name" d ON d.id = o.docket_id ${ORDER_STATS} ${ORDER_METRICS}
      LEFT JOIN ${flagCountsSql(cfg)} fc ON fc.order_id = o.id`,
    fallbackOrder: sql`coalesce(fc.high, 0) DESC, coalesce(fc.n, 0) DESC, o.po_date ASC, o.id ASC`,
    fields: {
      id: { text: sql`o.id::text`, raw: sql`o.id`, kind: 'number', searchable: false },
      poNumber: { text: sql`o.po_number`, kind: 'text' },
      poDate: { text: sql`to_char(o.po_date, 'YYYY-MM-DD')`, raw: sql`o.po_date`, kind: 'date', searchable: false },
      client: { text: CLIENT_LABEL_SQL, kind: 'text' },
      docketNo: { text: sql`coalesce(d.docket_no_qtn_no, o.docket_no)`, kind: 'text' },
      status: { text: STATUS_SQL, kind: 'text' },
      rework: {
        text: sql`(CASE WHEN o.order_type = 'REWORK' THEN 'Rework' WHEN EXISTS (SELECT 1 FROM orders rw WHERE rw.parent_order_id = o.id AND rw.order_type = 'REWORK' AND rw.cancel_status IS NULL) THEN 'Has rework' END)`,
        kind: 'text',
        searchable: false,
      },
      daysSincePo: { text: sql`(CURRENT_DATE - o.po_date)::text`, raw: sql`(CURRENT_DATE - o.po_date)`, kind: 'number', searchable: false },
      deliveryDue: { text: sql`to_char(o.delivery_due, 'YYYY-MM-DD')`, raw: sql`o.delivery_due`, kind: 'date', searchable: false },
      daysLate: {
        text: sql`(CASE WHEN o.delivery_due < CURRENT_DATE AND ${STATUS_SQL} NOT IN ('Dispatched', 'Billed', 'Closed', 'Cancelled', 'Short-closed', 'Superseded', 'Supply history (from Tally)') THEN CURRENT_DATE - o.delivery_due END)::text`,
        raw: sql`(CASE WHEN o.delivery_due < CURRENT_DATE AND ${STATUS_SQL} NOT IN ('Dispatched', 'Billed', 'Closed', 'Cancelled', 'Short-closed', 'Superseded', 'Supply history (from Tally)') THEN CURRENT_DATE - o.delivery_due END)`,
        kind: 'number',
        searchable: false,
      },
      orderedMt: r3(sql`m.ordered_kg / 1000`),
      cutMt: r3(sql`m.cut_kg / 1000`),
      galvanisedMt: r3(sql`m.galv_kg / 1000`),
      inspectedMt: r3(sql`m.insp_kg / 1000`),
      dispatchedMt: r3(sql`s.disp_wt / 1000`),
      billedRs: r0(sql`s.inv_total`),
      collectedRs: r0(sql`s.coll_total`),
      outstandingRs: r0(OUTSTANDING_SQL),
      flags: { text: sql`coalesce(fc.n, 0)::text`, raw: sql`coalesce(fc.n, 0)`, kind: 'number', searchable: false },
      highFlags: { text: sql`coalesce(fc.high, 0)::text`, raw: sql`coalesce(fc.high, 0)`, kind: 'number', searchable: false },
    },
  };
}

/** Open orders only unless extra.closed = "1"; extra.flagged = "1" keeps orders with flags. */
function overviewExtra(query: TableQuery): Prisma.Sql[] {
  const out: Prisma.Sql[] = [];
  if (String(query.extra?.closed ?? '') !== '1') out.push(sql`${STATUS_SQL} NOT IN ('Closed', 'Cancelled', 'Short-closed', 'Superseded', 'Supply history (from Tally)')`);
  if (String(query.extra?.flagged ?? '') === '1') out.push(sql`coalesce(fc.n, 0) > 0`);
  return out;
}

export async function listOverview(query: TableQuery): Promise<TablePage<OverviewRow, OverviewMeta>> {
  const spec = await overviewSpec();
  const [{ rows, agg }, tally] = await Promise.all([
    fetchPage<OverviewRow, OverviewMeta & { total: number; ids: number[] | null; appOrders: number }>(
      spec,
      query,
      sql`count(*)::int AS total, coalesce(sum(m.ordered_kg), 0)::float / 1000 AS "orderedMt",
      coalesce(sum(s.disp_wt), 0)::float / 1000 AS "dispatchedMt", coalesce(sum(${OUTSTANDING_SQL}), 0)::float AS "outstandingRs",
      coalesce(sum(greatest(coalesce(m.ordered_kg, 0) - coalesce(s.disp_wt, 0), 0)), 0)::float / 1000 AS "balanceMt",
      count(*) FILTER (WHERE ${OUTSTANDING_SQL} > 0)::int AS "appOrders", array_agg(o.id) AS ids`,
      overviewExtra(query),
    ),
    tallyMoney().catch(() => null),
  ]);
  // One source with the tiles (Puja 06-12-2026): Tally T10 per order for the orders in the table, when loaded.
  const { ids, appOrders, ...aggRest } = agg;
  const tl = tally ? (ids ?? []).map((id) => tally.byOrder.get(Number(id)) ?? 0) : null;
  const money = tl
    ? { outstandingRs: tl.reduce((a, x) => a + x, 0), outstandingOrders: tl.filter((x) => x > 0).length, moneySource: 'Tally' as const }
    : { outstandingRs: aggRest.outstandingRs, outstandingOrders: appOrders, moneySource: 'App' as const };
  const page = plain(rows);
  const bn = page.length ? await orderBottlenecks(page.map((r) => r.id)).catch(() => new Map()) : new Map();
  const { total, ...meta0 } = aggRest;
  const meta = { ...meta0, ...money };
  return {
    rows: page.map((r) => {
      const b = bn.get(r.id);
      return { ...r, bottleneck: b?.operation ?? null, bottleneckDays: b ? Math.round(b.days * 10) / 10 : null };
    }),
    total,
    meta,
  };
}

export async function listOverviewFacet(key: string, query: TableQuery) {
  return fetchFacet(await overviewSpec(), key, query, overviewExtra(query));
}

/** Headline numbers and the stage funnel for the Control Tower. */
export async function overviewStats(): Promise<OverviewStats> {
  const [byStatus, money, month, flags] = await Promise.all([
    // One row per order, its latest stage (Puja 06-12-2026): balance per order never below 0; rework orders apart.
    prisma.$queryRaw<{ id: number; po: string; status: string; rework: boolean; kg: number; bal: number }[]>(sql`SELECT o.id, o.po_number AS po, ${STATUS_SQL} AS status,
        (o.order_type = 'REWORK') AS rework, coalesce(nullif(s.bom_wt, 0), s.quoted_mt * 1000, 0)::float AS kg,
        greatest(coalesce(nullif(s.bom_wt, 0), s.quoted_mt * 1000, 0) - coalesce(s.disp_wt, 0), 0)::float AS bal
      FROM orders o ${ORDER_STATS}`),
    prisma.$queryRaw<{ billed: number; collected: number; outstanding: number; overdue: number }[]>(sql`SELECT
        coalesce(sum(r.total_amount), 0)::float AS billed, coalesce(sum(ic.amt), 0)::float AS collected,
        coalesce(sum(${INVOICE_OUTSTANDING}), 0)::float AS outstanding,
        coalesce(sum(${INVOICE_OUTSTANDING}) FILTER (WHERE r.due_date < CURRENT_DATE), 0)::float AS overdue
      FROM invoices r LEFT JOIN LATERAL (SELECT coalesce(sum(c.amount), 0) AS amt, coalesce(sum(c.retention), 0) AS ret
        FROM collections c WHERE c.invoice_id = r.id) ic ON TRUE`),
    prisma.$queryRaw<{ mt: number }[]>(sql`SELECT coalesce(sum(wt_kg), 0)::float / 1000 AS mt FROM dispatches
      WHERE dispatch_date >= date_trunc('month', CURRENT_DATE) AND dispatch_date < date_trunc('month', CURRENT_DATE) + interval '1 month'`),
    listFlags(),
  ]);
  // Advance / on-account receipts are not on an invoice; add them to collected.
  const [onAccount] = await prisma.$queryRaw<{ amt: number }[]>(sql`SELECT coalesce(sum(amount), 0)::float AS amt FROM collections WHERE invoice_id IS NULL`);
  // One money source (Puja 06-12-2026): Tally when loaded, else the app invoices / collections.
  const tally = await tallyMoney().catch(() => null);
  const appOut = await prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM orders o ${ORDER_STATS} WHERE ${OUTSTANDING_SQL} > 0`).catch(() => [{ n: 0 }]);
  const orders = byStatus.filter((r) => !r.rework);
  const openList = orders.filter((r) => !CLOSED_STATUSES.includes(r.status));
  const map = new Map<string, { orders: number; mt: number; orderedMt: number }>();
  for (const r of orders) {
    const g = map.get(r.status) ?? { orders: 0, mt: 0, orderedMt: 0 };
    g.orders += 1;
    g.mt += r.bal / 1000;
    g.orderedMt += r.kg / 1000;
    map.set(r.status, g);
  }
  // Every stage present is shown (ORDER_STATUSES order, then any other) so the stages always add up.
  const statuses = [...ORDER_STATUSES.filter((x) => !x.startsWith('Rework')), ...[...map.keys()].filter((k) => !(ORDER_STATUSES as readonly string[]).includes(k) || k.startsWith('Rework'))];
  const funnel = [...new Set(statuses)].map((st) => ({ status: st, orders: map.get(st)?.orders ?? 0, mt: map.get(st)?.mt ?? 0, orderedMt: map.get(st)?.orderedMt ?? 0 }));
  const openStages = funnel.filter((f) => !CLOSED_STATUSES.includes(f.status));
  const shown = new Set(openStages.map((f) => f.status));
  const offenders = openList.filter((r) => !shown.has(r.status)).map((r) => ({ id: r.id, po: r.po, status: r.status }));
  const openOrders = openList.length;
  const pipelineMt = openList.reduce((a, r) => a + r.bal / 1000, 0);
  const stagesOrders = openStages.reduce((a, f) => a + f.orders, 0);
  const stagesMt = openStages.reduce((a, f) => a + f.mt, 0);
  const billedMt = tally?.billedMt ?? null;
  return {
    openOrders,
    pipelineMt,
    orderedMt: openList.reduce((a, r) => a + r.kg / 1000, 0),
    billedMt,
    reworkOpen: byStatus.filter((r) => r.rework && !CLOSED_STATUSES.includes(r.status)).length,
    stageCheck: { stagesOrders, stagesMt, ok: stagesOrders === openOrders && Math.abs(stagesMt - pipelineMt) < 0.05 && !offenders.length, offenders },
    dispatchedThisMonthMt: month[0]?.mt ?? 0,
    billedRs: tally ? (tally.billed ?? 0) : (money[0]?.billed ?? 0),
    collectedRs: tally ? (tally.collected ?? 0) : (money[0]?.collected ?? 0) + (onAccount?.amt ?? 0),
    outstandingRs: tally ? tally.outstanding : (money[0]?.outstanding ?? 0),
    overdueRs: tally ? tally.overdue : (money[0]?.overdue ?? 0),
    moneySource: tally ? 'Tally' : 'App',
    moneyAsOn: tally?.asOn ?? null,
    moneyFrom: tally?.from ?? null,
    outstandingOrders: tally ? [...tally.byOrder.values()].filter((x) => x > 0).length : (appOut[0]?.n ?? 0),
    outstandingUnmatched: tally?.unmatched ?? 0,
    flags: flags.length,
    highFlags: flags.filter((f) => f.severity === 'high').length,
    unmappedProduction: await prisma.dailyProductionEntry.count({ where: { status: 'MANUAL' } }),
    // Drawings for approval submitted to the client and not approved after 7 days.
    approvalOverdue: await prisma.drawingFile.count({
      where: { kind: 'FOR_APPROVAL', status: 'CURRENT', approvalStatus: 'SUBMITTED', submittedAt: { lt: new Date(Date.now() - AWAITING_APPROVAL_DAYS * 86400000) } },
    }),
    funnel,
  };
}

/** Pipeline, flags and bottleneck of one order (order page Summary tab). */
export async function orderSummary(orderId: number): Promise<OrderSummary> {
  const [rows, flags, bn] = await Promise.all([
    prisma.$queryRaw<Pipeline[]>(sql`SELECT coalesce(m.ordered_kg, 0)::float AS "orderedKg", coalesce(m.cut_kg, 0)::float AS "cutKg",
        coalesce(m.galv_kg, 0)::float AS "galvanisedKg", coalesce(m.insp_kg, 0)::float AS "inspectedKg",
        coalesce(s.disp_wt, 0)::float AS "dispatchedKg", o.contract_value::float AS "contractValue",
        coalesce(s.inv_total, 0)::float AS "billedRs", coalesce(s.coll_total, 0)::float AS "collectedRs",
        coalesce(s.ret_held, 0)::float AS "retentionRs", ${OUTSTANDING_SQL}::float AS "outstandingRs"
      FROM orders o ${ORDER_STATS} ${ORDER_METRICS} WHERE o.id = ${orderId}`),
    listFlags([orderId]),
    orderBottlenecks([orderId]).catch(() => new Map()),
  ]);
  const b = bn.get(orderId);
  return {
    pipeline: rows[0] ?? {
      orderedKg: 0, cutKg: 0, galvanisedKg: 0, inspectedKg: 0, dispatchedKg: 0, contractValue: null,
      billedRs: 0, collectedRs: 0, retentionRs: 0, outstandingRs: 0,
    },
    flags,
    bottleneck: b ? { operation: b.operation, days: b.days, totalDays: b.totalDays } : null,
  };
}

const AGEING_ORDER = ['Not due', '1-30 days', '31-60 days', '61-90 days', '>90 days'];

/** Outstanding invoices by days past due (retention excluded). Optional one order. */
export async function billingAgeing(orderId?: number): Promise<AgeingBucket[]> {
  const scope = orderId ? sql`AND r.order_id = ${orderId}` : sql``;
  const rows = await prisma.$queryRaw<AgeingBucket[]>(sql`SELECT ${AGEING_SQL} AS bucket, count(*)::int AS invoices,
      coalesce(sum(${INVOICE_OUTSTANDING}), 0)::float AS amount
    FROM invoices r LEFT JOIN LATERAL (SELECT coalesce(sum(c.amount), 0) AS amt, coalesce(sum(c.retention), 0) AS ret
      FROM collections c WHERE c.invoice_id = r.id) ic ON TRUE
    WHERE ${INVOICE_OUTSTANDING} > 0 ${scope} GROUP BY 1`);
  const map = new Map(rows.map((r) => [r.bucket, r]));
  return AGEING_ORDER.map((b) => map.get(b) ?? { bucket: b, invoices: 0, amount: 0 });
}

/** State-wise orders in hand and dispatches; cancelled / superseded orders are left out. */
export async function stateSummary(): Promise<StateSummaryRow[]> {
  const closed = Prisma.join(CLOSED_STATUSES);
  const rows = await prisma.$queryRaw<StateSummaryRow[]>(sql`SELECT x.state, count(*)::int AS orders,
      count(*) FILTER (WHERE x.status NOT IN (${closed}))::int AS "openOrders",
      coalesce(sum(greatest(x.ordered_kg - x.disp_kg, 0)) FILTER (WHERE x.status NOT IN (${closed})), 0)::float / 1000 AS "inHandMt",
      coalesce(sum(x.disp_kg), 0)::float / 1000 AS "dispatchedMt",
      coalesce(sum(x.month_kg), 0)::float / 1000 AS "dispatchedThisMonthMt",
      coalesce(sum(x.billed), 0)::float AS "billedRs"
    FROM (SELECT nullif(btrim(o.state), '') AS state, ${STATUS_SQL} AS status,
            coalesce(nullif(s.bom_wt, 0), s.quoted_mt * 1000, 0) AS ordered_kg, coalesce(s.disp_wt, 0) AS disp_kg,
            (SELECT coalesce(sum(d.wt_kg), 0) FROM dispatches d WHERE d.order_id = o.id
               AND d.dispatch_date >= date_trunc('month', CURRENT_DATE)) AS month_kg,
            coalesce(s.inv_total, 0) AS billed
          FROM orders o ${ORDER_STATS} WHERE o.cancel_status IS NULL) x
    GROUP BY x.state ORDER BY 4 DESC, 1 NULLS LAST`);
  return plain(rows);
}
