import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { fetchFacet, fetchPage, num, plain, type TableSpec } from '@/lib/serverTable';
import type { TablePage, TableQuery } from '@/components/data-table/types';
import { creditNoteSum } from '@/modules/finance/server/creditNotesSql';
import { LASER_CLIENT } from '@/lib/orders/clientRef';
import { HOLD_STATUS, REWORK_ORDER_STATUS, type OrderRow, type OrdersMeta } from '../columns';

const sql = Prisma.sql;

const MT_UOMS = sql`('MT','MTS','TON','TONS','TONNE','TONNES')`;
const KG_UOMS = sql`('KG','KGS')`;

/** Tally unit, letters only, upper case ("Kgs." -> KGS). */
const TL_UOM = sql`upper(regexp_replace(coalesce(ts.uom, ''), '[^A-Za-z]', '', 'g'))`;
/** Tally sales lines linked to order o (sales <-> order map, shares applied), credit notes left out. */
const TL_LINKED = sql`FROM tl_order_links tl JOIN tl_sales ts ON ts.id = tl.tl_row_id
  WHERE tl.tl_table = 'tl_sales' AND tl.order_id = o.id AND coalesce(ts.voucher_type, '') NOT ILIKE '%credit%'`;

/**
 * Per-order figures, one lateral row per order. The order's BOM is its latest upload.
 * Status is derived from what exists, so it can never go stale.
 *
 * Supplied (disp_wt) = the higher of the app dispatch entries and the Tally sales invoices mapped to the order
 * (+ app dispatches before the first Tally sales voucher) – Puja 06-12-2026, fix list 1: Tally invoices count as
 * dispatched. A supply-history order (made from Tally, cancel_status SUPPLY_HISTORY) is fully supplied: never a
 * balance. app_disp_wt = the app dispatch entries alone; tally_kg / tally_n = mapped Tally kg / lines;
 * tally_cover = the Tally invoices cover every PO line qty in its own unit (Nos / Mtr / Set orders have no kg).
 */
export const ORDER_STATS = sql`LEFT JOIN LATERAL (
  SELECT x.*,
    nullif(CASE WHEN o.cancel_status = 'SUPPLY_HISTORY'
        THEN greatest(coalesce(x.app_disp_wt, 0), coalesce(x.tally_kg, 0) + coalesce(x.pre_disp_wt, 0), coalesce(nullif(x.bom_wt, 0), x.quoted_mt * 1000, 0))
        ELSE greatest(coalesce(x.app_disp_wt, 0), coalesce(x.tally_kg, 0) + coalesce(x.pre_disp_wt, 0)) END, 0) AS disp_wt
  FROM (SELECT
    t.kg AS tally_kg, t.n AS tally_n,
    (t.n > 0 AND EXISTS (SELECT 1 FROM order_po_lines pl WHERE pl.order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM (SELECT upper(regexp_replace(coalesce(pl.unit, ''), '[^A-Za-z]', '', 'g')) AS u, sum(pl.qty) AS q
          FROM order_po_lines pl WHERE pl.order_id = o.id GROUP BY 1) p
        WHERE p.q > coalesce((SELECT sum(tl.share * ts.qty) ${TL_LINKED} AND ${TL_UOM} = p.u), 0) + 0.001)) AS tally_cover,
    (SELECT sum(d.wt_kg) FROM dispatches d WHERE d.order_id = o.id
       AND d.dispatch_date < coalesce((SELECT min(voucher_date) FROM tl_sales), DATE '9999-12-31')) AS pre_disp_wt,
    (SELECT u.status FROM bom_uploads u WHERE u.order_id = o.id ORDER BY u.id DESC LIMIT 1) AS bom_status,
    (SELECT sum(p.total_wt_kg) FROM bom_pieces p
       WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = o.id) AND NOT p.scope_removed AND NOT p.client_supply) AS bom_wt,
    -- Quoted MT is the PO's own quantity (lines read from the PO copy); the docket's item list is
    -- shared by every order on that docket, so it is used only for an order without PO lines.
    CASE WHEN EXISTS (SELECT 1 FROM order_po_lines pl WHERE pl.order_id = o.id)
      THEN (SELECT sum(CASE WHEN upper(btrim(pl.unit)) IN ${MT_UOMS} THEN pl.qty
                            WHEN upper(btrim(pl.unit)) IN ${KG_UOMS} THEN pl.qty / 1000 END)
              FROM order_po_lines pl WHERE pl.order_id = o.id)
      ELSE (SELECT sum(CASE WHEN upper(btrim(l.uom)) IN ${MT_UOMS} THEN ${num(sql`l.qty`)}
                            WHEN upper(btrim(l.uom)) IN ${KG_UOMS} THEN ${num(sql`l.qty`)} / 1000 END)
              FROM order_lines l WHERE l.order_id = o.id) END - coalesce(o.cancelled_mt, 0) AS quoted_mt,
    EXISTS (SELECT 1 FROM rm_indents ri WHERE ri.order_id = o.id AND ri.status = 'ISSUED') AS indent_issued,
    EXISTS (SELECT 1 FROM rm_receipts rr JOIN rm_receipt_lots rl ON rl.receipt_id = rr.id WHERE rr.order_id = o.id) AS rm_received,
    (EXISTS (SELECT 1 FROM production_entries pe WHERE pe.order_id = o.id)
      OR EXISTS (SELECT 1 FROM production_cards pc JOIN production_jobs pj ON pj.id = pc.job_id WHERE pj.order_id = o.id)) AS in_production,
    EXISTS (SELECT 1 FROM stage_inspections si WHERE si.order_id = o.id) AS stage_inspected,
    EXISTS (SELECT 1 FROM galv_challans g WHERE g.order_id = o.id AND g.direction = 'OUT') AS galv_out,
    EXISTS (SELECT 1 FROM galv_challans g WHERE g.order_id = o.id AND g.direction = 'IN') AS galv_in,
    EXISTS (SELECT 1 FROM inspections i WHERE i.order_id = o.id) AS inspected,
    EXISTS (SELECT 1 FROM dispatch_instructions x WHERE x.order_id = o.id) AS di_issued,
    (SELECT sum(d.wt_kg) FROM dispatches d WHERE d.order_id = o.id) AS app_disp_wt,
    (SELECT count(*) FROM dispatches d WHERE d.order_id = o.id) AS disp_count,
    (SELECT count(*) FROM dispatches d WHERE d.order_id = o.id
       AND NOT EXISTS (SELECT 1 FROM invoices iv WHERE iv.dispatch_id = d.id)) AS disp_unbilled,
    (SELECT count(*) FROM invoices iv WHERE iv.order_id = o.id) AS inv_count,
    (SELECT sum(iv.wt_kg) FROM invoices iv WHERE iv.order_id = o.id) AS inv_wt,
    -- Billed (Puja 19-12-2026 tile check: Orders page showed Outstanding -Rs 18.17 Cr because billed was app invoices only
    -- while collected takes every Tally receipt): the higher of app invoices and the Tally sales mapped to the order
    -- (taxable + tax, shares applied, less the credit notes against them) – the same Tally lines as executed / the profit card.
    NULLIF(GREATEST(coalesce((SELECT sum(iv.total_amount) FROM invoices iv WHERE iv.order_id = o.id), 0),
      coalesce((SELECT sum(tl.share * (coalesce(ts.taxable_value, 0) + coalesce(ts.tax_amount, 0))) ${TL_LINKED}), 0) - ${creditNoteSum('gross', sql`o.id`)}), 0) AS inv_total,
    (SELECT sum(c.amount) FROM collections c WHERE c.order_id = o.id) AS coll_total,
    (SELECT sum(c.retention) FROM collections c WHERE c.order_id = o.id) AS ret_held
  FROM (SELECT sum(tl.share * CASE WHEN ${TL_UOM} IN ('KG', 'KGS', 'KILOGRAM', 'KILOGRAMS') THEN ts.qty
                                  WHEN ${TL_UOM} IN ('MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES') THEN ts.qty * 1000 END) AS kg,
          count(*)::int AS n
        ${TL_LINKED}) t
  ) x
) s ON TRUE`;

/**
 * Every ordered kg supplied (app dispatches or Tally invoices, see ORDER_STATS): BOM weight, else the PO / quoted MT;
 * or the mapped Tally invoices cover every PO line in its own unit (Nos / Mtr / Set).
 */
const FULLY_DISPATCHED = sql`((s.disp_count > 0 OR s.tally_n > 0) AND (
  (coalesce(s.bom_wt, 0) > 0 AND s.disp_wt >= s.bom_wt)
  OR (coalesce(s.bom_wt, 0) = 0 AND coalesce(s.quoted_mt, 0) > 0 AND s.disp_wt >= s.quoted_mt * 1000 - 0.001)
  OR coalesce(s.tally_cover, false)))`;
/**
 * Fully dispatched and every dispatch billed: app invoices (by weight, or every dispatch linked to an invoice), or the
 * Tally invoices mapped to the order cover what went out.
 */
const FULLY_BILLED = sql`(${FULLY_DISPATCHED} AND (
  (s.inv_count > 0 AND (coalesce(s.inv_wt, 0) >= coalesce(s.app_disp_wt, 0) OR s.disp_unbilled = 0))
  OR (s.tally_n > 0 AND (coalesce(s.tally_cover, false) OR coalesce(s.tally_kg, 0) + coalesce(s.pre_disp_wt, 0) >= coalesce(s.app_disp_wt, 0)))))`;

const REWORK_STATUS_SQL = Prisma.raw(
  `(SELECT CASE rw.status ${Object.entries(REWORK_ORDER_STATUS)
    .map(([k, v]) => `WHEN '${k}' THEN '${v.replace(/'/g, "''")}'`)
    .join(' ')} ELSE rw.status END FROM rework_orders rw WHERE rw.order_id = o.id)`,
);

/** Furthest step reached, derived from the data (never typed). See ORDER_STATUSES. */
export const STATUS_SQL = sql`(CASE
  WHEN o.cancel_status = 'SUPERSEDED' THEN 'Superseded'
  WHEN o.cancel_status = 'CANCELLED' THEN 'Cancelled'
  WHEN o.cancel_status = 'SHORT_CLOSED' THEN 'Short-closed'
  WHEN o.cancel_status = 'CLOSED' THEN 'Closed'
  WHEN o.cancel_status = 'SUPPLY_HISTORY' THEN 'Supply history (from Tally)'
  -- Rework order (Puja 30-11): its own status until production / inspection / dispatch data exists,
  -- or once it is typed closed / cancelled.
  WHEN o.order_type = 'REWORK' AND (EXISTS (SELECT 1 FROM rework_orders rw WHERE rw.order_id = o.id AND rw.status IN ('CLOSED', 'CANCELLED'))
    OR NOT (s.in_production OR s.stage_inspected OR s.galv_out OR s.inspected OR s.di_issued OR s.disp_count > 0)) THEN ${REWORK_STATUS_SQL}
  WHEN ${FULLY_BILLED} AND coalesce(s.coll_total, 0) >= s.inv_total THEN 'Closed'
  WHEN ${FULLY_BILLED} THEN 'Billed'
  WHEN ${FULLY_DISPATCHED} THEN 'Dispatched'
  WHEN s.disp_count > 0 OR s.tally_n > 0 THEN 'Part dispatched'
  WHEN s.di_issued THEN 'DI issued'
  WHEN s.inspected THEN 'Inspected'
  WHEN s.galv_in THEN 'Galvanised'
  WHEN s.galv_out THEN 'At galvanising'
  WHEN s.stage_inspected THEN 'Stage inspected'
  WHEN s.in_production THEN 'In production'
  WHEN s.rm_received THEN 'RM received'
  WHEN s.indent_issued THEN 'RM indented'
  WHEN o.on_hold THEN ${Prisma.raw(`'${HOLD_STATUS.replace(/'/g, "''")}'`)}
  WHEN s.bom_status = 'CORRECT' THEN 'BOM correct'
  WHEN s.bom_status IS NOT NULL THEN 'BOM uploaded'
  ELSE 'PO received' END)`;

/** Client with one master name for every Laser Power & Infra spelling (src/lib/orders/clientRef.ts). */
export const CLIENT_SQL = sql`(CASE WHEN coalesce(nullif(o.client, ''), d.party_name) ~* 'laser[[:space:]]*power[[:space:]]*(&|and)?[[:space:]]*infra'
  THEN ${LASER_CLIENT} ELSE coalesce(nullif(o.client, ''), d.party_name) END)`;
/** Project ref. = project / end client / scheme (searchable). */
export const PROJECT_REF_SQL = sql`nullif(concat_ws(' / ', nullif(btrim(o.project), ''), nullif(btrim(o.end_client), ''), nullif(btrim(o.scheme), '')), '')`;
/**
 * The client as clientLabel() shows it, in SQL (registers, searchable / filterable as text):
 * LASER POWER & INFRA LIMITED (State – project ref · PO dt dd-mm-yyyy); other clients: the name.
 * Needs only the `orders o` alias (the docket party name is read by sub-select), so any query on orders can use it.
 */
const PARTY_SQL = sql`coalesce(nullif(o.client, ''), (SELECT dp.party_name FROM "docket-party-name" dp WHERE dp.id = o.docket_id))`;
export const CLIENT_LABEL_SQL = sql`(CASE WHEN ${PARTY_SQL} ~* 'laser[[:space:]]*power[[:space:]]*(&|and)?[[:space:]]*infra'
  THEN CAST(${LASER_CLIENT.toUpperCase()} AS text) || ' (' || coalesce(nullif(btrim(o.state), ''), 'State missing') || ' – '
    || CASE WHEN nullif(btrim(o.project), '') IS NOT NULL THEN ${PROJECT_REF_SQL}
            ELSE concat_ws(' / ', 'Project ref. missing', nullif(btrim(o.end_client), ''), nullif(btrim(o.scheme), '')) END
    || coalesce(' · PO dt ' || to_char(o.po_date, 'DD-MM-YYYY'), '') || ')'
  ELSE ${PARTY_SQL} || coalesce(' (PO dt ' || to_char(o.po_date, 'DD-MM-YYYY') || ')', '') END)`;

const mt = (e: Prisma.Sql) => ({ text: sql`round((${e})::numeric, 3)::text`, raw: sql`round((${e})::numeric, 3)::float` });
const rs = (e: Prisma.Sql) => ({ text: sql`round((${e})::numeric, 0)::text`, raw: sql`round((${e})::numeric, 2)::float` });
/** Invoiced minus collected minus retention held (retention is a separate receivable). */
export const OUTSTANDING_SQL = sql`(coalesce(s.inv_total, 0) - coalesce(s.coll_total, 0) - coalesce(s.ret_held, 0))`;

const SPEC: TableSpec = {
  from: sql`orders o JOIN "docket-party-name" d ON d.id = o.docket_id ${ORDER_STATS}`,
  fallbackOrder: sql`o.po_date DESC, o.id DESC`,
  fields: {
    id: { text: sql`o.id::text`, raw: sql`o.id`, kind: 'number', searchable: false },
    poNumber: { text: sql`o.po_number`, kind: 'text' },
    poDate: { text: sql`to_char(o.po_date, 'YYYY-MM-DD')`, raw: sql`o.po_date`, kind: 'date', searchable: false },
    docketNo: { text: sql`coalesce(d.docket_no_qtn_no, o.docket_no)`, kind: 'text' },
    client: { text: CLIENT_SQL, kind: 'text' },
    // Puja 28-11 (msgs 5-6): State column + filter; project ref. searchable and filterable.
    state: { text: sql`nullif(btrim(o.state), '')`, kind: 'text' },
    projectRef: { text: PROJECT_REF_SQL, kind: 'text' },
    project: { text: sql`o.project`, kind: 'text', searchable: false },
    endClient: { text: sql`o.end_client`, kind: 'text', searchable: false },
    scheme: { text: sql`o.scheme`, kind: 'text', searchable: false },
    utility: { text: sql`d.utility`, kind: 'text' },
    quotedMt: { ...mt(sql`s.quoted_mt`), kind: 'number', searchable: false },
    bomMt: { ...mt(sql`s.bom_wt / 1000`), kind: 'number', searchable: false },
    dispatchedMt: { ...mt(sql`s.disp_wt / 1000`), kind: 'number', searchable: false },
    // Made / balance (Puja 20-12-2026): pieces cut or taken from stock per mark of the latest BOM, capped at the BOM qty.
    madeMt: { ...mt(sql`(SELECT sum(least(p.total_qty, coalesce(c.n, 0)) * p.total_wt_kg / nullif(p.total_qty, 0)) / 1000
        FROM bom_pieces p
        LEFT JOIN LATERAL (SELECT coalesce((SELECT sum(pe.pieces) FROM production_entries pe WHERE pe.order_id = o.id AND upper(btrim(pe.mark_no)) = upper(btrim(p.mark_no)) AND pe.operation IN ('CROPPING', 'SHEARING')), 0)
          + coalesce((SELECT sum(sa.pcs) FROM stock_allocations sa WHERE sa.order_id = o.id AND upper(btrim(sa.mark_no)) = upper(btrim(p.mark_no)) AND sa.status = 'APPROVED' AND sa.source_kind <> 'CUT_PIECE'), 0) AS n) c ON true
       WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = o.id) AND coalesce(p.total_qty, 0) > 0 AND NOT p.scope_removed AND NOT p.client_supply)`), kind: 'number', searchable: false },
    balanceMt: { ...mt(sql`greatest(coalesce(s.bom_wt, s.quoted_mt * 1000, 0) - coalesce(s.disp_wt, 0), 0) / 1000`), kind: 'number', searchable: false },
    deliveryDue: { text: sql`to_char(o.delivery_due, 'YYYY-MM-DD')`, raw: sql`o.delivery_due`, kind: 'date', searchable: false },
    billedRs: { ...rs(sql`s.inv_total`), kind: 'number', searchable: false },
    collectedRs: { ...rs(sql`s.coll_total`), kind: 'number', searchable: false },
    outstandingRs: { ...rs(OUTSTANDING_SQL), kind: 'number', searchable: false },
    status: { text: STATUS_SQL, kind: 'text' },
    // Rework order (Puja 30-11): "Rework" tag with the parent PO no. in brackets.
    orderType: { text: sql`o.order_type`, kind: 'text', searchable: false },
    parentPo: { text: sql`(SELECT p.po_number FROM orders p WHERE p.id = o.parent_order_id)`, kind: 'text' },
  },
};

const AGG = sql`count(*)::int AS total,
  coalesce(sum(s.quoted_mt), 0)::float AS "quotedMt",
  coalesce(sum(s.bom_wt), 0)::float / 1000 AS "bomMt",
  coalesce(sum(s.disp_wt), 0)::float / 1000 AS "dispatchedMt",
  coalesce(sum(s.inv_total), 0)::float AS "billedRs",
  coalesce(sum(s.coll_total), 0)::float AS "collectedRs",
  coalesce(sum(${OUTSTANDING_SQL}), 0)::float AS "outstandingRs"`;

/**
 * "His orders" for the Production role (Puja 01-12-2026, msg 9 §2): live orders with production
 * activity – a cutting / production job (machine plan, production card), a production entry or a
 * daily production entry.
 */
const PRODUCTION_SCOPE_SQL = sql`(o.cancel_status IS NULL AND (
  EXISTS (SELECT 1 FROM production_jobs pj WHERE pj.order_id = o.id)
  OR EXISTS (SELECT 1 FROM production_entries pe WHERE pe.order_id = o.id)
  OR EXISTS (SELECT 1 FROM daily_production_entries dpe WHERE dpe.order_id = o.id)))`;
const scopeSql = (scope: 'production' | 'all') => (scope === 'production' ? [PRODUCTION_SCOPE_SQL] : []);

export async function listOrders(query: TableQuery, scope: 'production' | 'all' = 'all'): Promise<TablePage<OrderRow, OrdersMeta>> {
  const { rows, agg } = await fetchPage<OrderRow, OrdersMeta & { total: number }>(SPEC, query, AGG, scopeSql(scope));
  const { total, ...meta } = agg;
  return { rows: plain(rows), total, meta };
}

export const listOrdersFacet = (key: string, query: TableQuery, scope: 'production' | 'all' = 'all') => fetchFacet(SPEC, key, query, scopeSql(scope));

export interface OrderDetail {
  id: number;
  docketId: number;
  docketNo: string | null;
  poNumber: string;
  poDate: string;
  client: string | null;
  utility: string | null;
  remarks: string | null;
  state: string | null;
  project: string | null;
  endClient: string | null;
  scheme: string | null;
  deliveryAddress: string | null;
  status: string;
  quotedMt: number | null;
  bomMt: number | null;
  dispatchedMt: number | null;
  bomStatus: string | null;
  contractValue: number | null;
  deliveryDue: string | null;
  createdByName: string | null;
  createdAt: string;
  /** M15: PO_COPY when the order was read from the attached PO. */
  poSource: string | null;
  onHold: boolean;
  holdReason: string | null;
  cancelStatus: string | null;
  cancelReason: string | null;
  cancelNote: string | null;
  cancelDate: string | null;
  cancelledByName: string | null;
  cancelledMt: number | null;
  replacedByPo: string | null;
  jobStatus: string | null;
  jobNote: string | null;
  /** PO | REWORK (Puja 30-11). */
  orderType: string;
  parentOrderId: number | null;
  parentPo: string | null;
  /** Rework orders made against this order. */
  reworks: { orderId: number; poNumber: string }[];
  /** Latest client PO copy on file (file name + date it was attached); null = none. Hidden for roles without po.view. */
  poCopy: { fileName: string; attachedOn: string } | null;
  /** Supply history (from Tally) details (Puja 06-12-2026); null = a normal order. */
  supplyHistory: { ref: string; status: string | null; poCopyPending: boolean; tallySoNo: string | null; mcNo: string | null; mcDate: string | null; poDateSource: string | null } | null;
  lines:{ id: number; itemName: string | null; ourItemName: string | null; uom: string | null; qty: string | null; price: string | null; weightPerPiece: string | null }[];
}

export async function getOrder(id: number): Promise<OrderDetail | null> {
  const rows = await prisma.$queryRaw<Omit<OrderDetail, 'lines' | 'reworks' | 'poCopy' | 'supplyHistory'>[]>(sql`SELECT o.id, o.docket_id AS "docketId",
      coalesce(d.docket_no_qtn_no, o.docket_no) AS "docketNo", o.po_number AS "poNumber",
      to_char(o.po_date, 'YYYY-MM-DD') AS "poDate", ${CLIENT_SQL} AS client,
      d.utility, o.remarks, nullif(btrim(o.state), '') AS state, o.project, o.end_client AS "endClient", o.scheme,
      o.delivery_address AS "deliveryAddress", ${STATUS_SQL} AS status,
      round(s.quoted_mt::numeric, 3)::float AS "quotedMt", round((s.bom_wt / 1000)::numeric, 3)::float AS "bomMt",
      round((s.disp_wt / 1000)::numeric, 3)::float AS "dispatchedMt", s.bom_status AS "bomStatus",
      o.contract_value::float AS "contractValue", to_char(o.delivery_due, 'YYYY-MM-DD') AS "deliveryDue",
      o.created_by_name AS "createdByName", o.created_at AS "createdAt",
      o.po_source AS "poSource", o.on_hold AS "onHold", o.hold_reason AS "holdReason",
      o.job_status AS "jobStatus", o.job_note AS "jobNote",
      o.cancel_status AS "cancelStatus", o.cancel_reason AS "cancelReason", o.cancel_note AS "cancelNote",
      to_char(o.cancel_date, 'YYYY-MM-DD') AS "cancelDate", o.cancelled_by_name AS "cancelledByName", o.cancelled_mt::float AS "cancelledMt",
      (SELECT r.po_number FROM orders r WHERE r.id = o.replaced_by_order_id) AS "replacedByPo",
      o.order_type AS "orderType", o.parent_order_id AS "parentOrderId",
      (SELECT p.po_number FROM orders p WHERE p.id = o.parent_order_id) AS "parentPo"
    FROM orders o JOIN "docket-party-name" d ON d.id = o.docket_id ${ORDER_STATS}
    WHERE o.id = ${id}`);
  if (!rows[0]) return null;
  // Independent reads side by side (23-12-2026: live DB on Neon, every round trip crosses the internet).
  const [lines, reworks, po, supplyHistory] = await Promise.all([
    prisma.orderLine.findMany({
      where: { orderId: id },
      orderBy: { id: 'asc' },
      select: { id: true, itemName: true, ourItemName: true, uom: true, qty: true, price: true, weightPerPiece: true },
    }),
    prisma.order.findMany({ where: { parentOrderId: id }, orderBy: { id: 'asc' }, select: { id: true, poNumber: true } }),
    // Latest PO copy attached to the order (opened via /api/orders/<id>/po-copy).
    prisma.orderDocument.findFirst({
      where: { orderId: id, kind: 'PO', s3Key: { not: null } },
      orderBy: { id: 'desc' },
      select: { s3Key: true, fileName: true, createdAt: true },
    }),
    import('@/modules/finance/server/tallyHistoryOrders').then((m) => m.supplyHistoryOf(id)),
  ]);
  const poCopy = po?.s3Key
    ? { fileName: po.fileName, attachedOn: new Date(po.createdAt.getTime() + 330 * 60_000).toISOString().slice(0, 10) /* IST */ }
    : null;
  return { ...plain(rows)[0], lines, reworks: reworks.map((r) => ({ orderId: r.id, poNumber: r.poNumber })), poCopy, supplyHistory };
}

/** Dockets for the "New order" picker: number or party contains `q`. */
export async function searchDockets(q: string) {
  const term = q.trim();
  const rows = await prisma.dockerPartyName.findMany({
    where: term
      ? {
          OR: [
            { docketNoQtnNo: { contains: term, mode: 'insensitive' } },
            { partyName: { contains: term, mode: 'insensitive' } },
            { utility: { contains: term, mode: 'insensitive' } },
          ],
        }
      : undefined,
    orderBy: { id: 'desc' },
    take: 20,
    select: { id: true, docketNoQtnNo: true, partyName: true, utility: true, _count: { select: { orders: true } } },
  });
  return rows.map((r) => ({ id: r.id, docketNo: r.docketNoQtnNo, party: r.partyName, utility: r.utility, orders: r._count.orders }));
}
