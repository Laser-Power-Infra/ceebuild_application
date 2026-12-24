import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { CLIENT_LABEL_SQL, ORDER_STATS, STATUS_SQL } from '@/modules/orders/server/query';
import { ORDER_METRICS } from '@/modules/overview/server/query';
import { executedOf } from '@/lib/dispatch/executed';
import { creditNetByOrder } from '@/modules/finance/server/creditNotesSql';
import type { PendingOrderRow } from '../types';

const sql = Prisma.sql;

/**
 * Legacy planning lines with the repeats removed (Puja M-list): the migrated planning sheet repeats a
 * line under several BOM sl nos (e.g. 8ABCL-1 / BW25Y-00006: 2,200 pcs on ~27 lines of CPL0000001).
 * Built on lg_v_order_stage, which already leaves out rows the legacy loader flagged (lg_row_flags
 * duplicate_of / excluded_reason); on top of that one line is kept per planning no + PO + mark (BOM sl
 * no when the mark is blank) + pieces, so repeats not yet flagged are not summed either.
 */
export const DEDUP_PLANNING_LINES = sql`(
  SELECT DISTINCT ON (v.planning_no, v.lg_order_id, coalesce(nullif(upper(btrim(v.mark_no)), ''), 'SL ' || coalesce(v.bom_sl_no, v.lg_row_id::text)), v.req_pcs)
         v.lg_row_id, v.planning_no, v.lg_order_id, v.mark_no, v.req_pcs, v.req_kg_std, v.sale_kg_std, v.stage
  FROM lg_v_order_stage v
  ORDER BY v.planning_no, v.lg_order_id, coalesce(nullif(upper(btrim(v.mark_no)), ''), 'SL ' || coalesce(v.bom_sl_no, v.lg_row_id::text)), v.req_pcs, v.lg_row_id)`;

/** Legacy stage of an order: the least advanced stage among its (de-duplicated) planning lines (flags from `dla`). */
const LEGACY_STAGE = sql`(CASE
    WHEN a.s_ns THEN 'Not started'
    WHEN a.s_prod THEN 'In production'
    WHEN a.s_galv THEN 'At galvanising'
    WHEN a.s_seg THEN 'Segregated (ready)'
    WHEN a.s_part THEN 'Part dispatched'
    WHEN a.s_disp THEN 'Dispatched'
    ELSE NULL END)`;

// Speed 24-12-2026: the de-duplicated planning lines summed once per legacy order (and per app order) in a CTE and
// looked up per order (one small row per order), in place of a scan of all of `dl` per order inside each correlated
// subquery (orders × lines → lines). Kept as per-row lookups (not a hash join) so the rows come back in the same order.
const DL_AGG = sql`dla AS MATERIALIZED (SELECT v.lg_order_id, sum(v.req_kg_std) AS req, sum(v.sale_kg_std) AS sale, count(*) AS n,
    bool_or(v.stage = 'NOT STARTED') AS s_ns, bool_or(v.stage IN ('IN PRODUCTION', 'AT ANIL')) AS s_prod,
    bool_or(v.stage IN ('AT GALVANISER', 'GALVANISED (IN)')) AS s_galv, bool_or(v.stage = 'SEGREGATED') AS s_seg,
    bool_or(v.stage = 'PART DISPATCHED') AS s_part, bool_or(v.stage = 'DISPATCHED') AS s_disp
  FROM dl v GROUP BY v.lg_order_id)`;

/**
 * "Pending orders as on date": every order, app and legacy (migrated sheets), with planned MT,
 * dispatched MT (up to the date), balance, stage, delivery date and days overdue. Orders linked to
 * an app order show once (app values; legacy planned / dispatched fill in where the app has none).
 */
export async function pendingOrders(asOn: string, includeCompleted = false): Promise<PendingOrderRow[]> {
  // Executed = Tally sales invoices mapped to the order (Puja 06-12-2026); dispatches before the first Tally sales
  // voucher still count (no invoice in the app for them). null = Tally sales not loaded.
  const tf = await prisma.$queryRaw<{ d: Date | null }[]>(sql`SELECT min(voucher_date) AS d FROM tl_sales`).catch(() => [{ d: null }]);
  const tallyFrom = tf[0]?.d ? tf[0].d.toISOString().slice(0, 10) : null;
  const pre = tallyFrom ?? '1900-01-01';
  const [app, legacy] = await Promise.all([
    prisma.$queryRaw<
      { id: number; po: string; client: string | null; project: string | null; po_date: Date; planned_kg: number | null; disp_kg: number | null; stage: string; due: Date | null; lg_planned_kg: number | null; lg_disp_kg: number | null; tally_kg: number | null; tally_value: number | null; pre_kg: number | null; unweighed: number; dup: number }[]
    >(sql`
      WITH dl AS MATERIALIZED ${DEDUP_PLANNING_LINES}, cx AS MATERIALIZED ${creditNetByOrder(sql`${asOn}::date`)},
        dlo AS MATERIALIZED (SELECT p.order_id, sum(p.req_kg_std) AS req, sum(p.sale_kg_std) AS sale, count(*) AS n
          FROM (SELECT lo.order_id, d.req_kg_std, d.sale_kg_std FROM dl d JOIN lg_order lo ON lo.id = d.lg_order_id WHERE lo.order_id IS NOT NULL) p GROUP BY p.order_id)
      SELECT o.id, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client, nullif(btrim(o.project), '') AS project, o.po_date,
        m.ordered_kg::float AS planned_kg,
        (SELECT sum(x.wt_kg) FROM dispatches x WHERE x.order_id = o.id AND x.dispatch_date <= ${asOn}::date)::float AS disp_kg,
        ${STATUS_SQL} AS stage, o.delivery_due AS due,
        (SELECT x.req FROM dlo x WHERE x.order_id = o.id)::float AS lg_planned_kg,
        greatest(
          (SELECT sum(coalesce(ld.kg_std, ld.kg_legacy)) FROM lg_v_dispatch ld JOIN lg_order lo ON lo.id = ld.eff_lg_order_id
             WHERE lo.order_id = o.id AND ld.dispatch_date <= ${asOn}::date),
          (SELECT x.sale FROM dlo x WHERE x.order_id = o.id))::float AS lg_disp_kg,
        -- Tally sales linked to the order (sales <-> order mapping, Puja 06-12-2026): billed kg closes the balance
        (SELECT sum(l.share * CASE
            WHEN upper(regexp_replace(coalesce(s.uom, ''), '[^A-Za-z]', '', 'g')) IN ('KG', 'KGS', 'KILOGRAM', 'KILOGRAMS') THEN s.qty
            WHEN upper(regexp_replace(coalesce(s.uom, ''), '[^A-Za-z]', '', 'g')) IN ('MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES') THEN s.qty * 1000 END)
           FROM tl_order_links l JOIN tl_sales s ON s.id = l.tl_row_id
           WHERE l.tl_table = 'tl_sales' AND l.order_id = o.id AND s.voucher_date <= ${asOn}::date AND coalesce(s.voucher_type, '') NOT ILIKE '%credit%')::float - coalesce((SELECT cx.kg FROM cx WHERE cx.order_id = o.id), 0)::float AS tally_kg,
        (SELECT sum(l.share * s.taxable_value) FROM tl_order_links l JOIN tl_sales s ON s.id = l.tl_row_id
           WHERE l.tl_table = 'tl_sales' AND l.order_id = o.id AND s.voucher_date <= ${asOn}::date AND coalesce(s.voucher_type, '') NOT ILIKE '%credit%')::float - coalesce((SELECT cx.value FROM cx WHERE cx.order_id = o.id), 0)::float AS tally_value,
        coalesce((SELECT cx.unweighed FROM cx WHERE cx.order_id = o.id), 0)::int AS unweighed,
        -- material out before Tally data starts (no invoice in the app for it)
        greatest(
          (SELECT sum(x.wt_kg) FROM dispatches x WHERE x.order_id = o.id AND x.dispatch_date < ${pre}::date AND x.dispatch_date <= ${asOn}::date),
          (SELECT sum(coalesce(ld.kg_std, ld.kg_legacy)) FROM lg_v_dispatch ld JOIN lg_order lo ON lo.id = ld.eff_lg_order_id
             WHERE lo.order_id = o.id AND ld.dispatch_date < ${pre}::date AND ld.dispatch_date <= ${asOn}::date))::float AS pre_kg,
        ((SELECT count(*) FROM lg_planning_line l JOIN lg_order lo ON lo.id = l.lg_order_id WHERE lo.order_id = o.id)
          - coalesce((SELECT x.n FROM dlo x WHERE x.order_id = o.id), 0))::int AS dup
      FROM orders o JOIN "docket-party-name" d ON d.id = o.docket_id ${ORDER_STATS} ${ORDER_METRICS}
      WHERE o.cancel_status IS NULL AND o.po_date <= ${asOn}::date`),
    prisma.$queryRaw<
      { id: number; po: string; client: string | null; project: string | null; po_date: Date | null; planned_kg: number | null; disp_kg: number | null; stage: string | null; dup: number }[]
    >(sql`
      WITH dl AS MATERIALIZED ${DEDUP_PLANNING_LINES}, ${DL_AGG}
      SELECT lo.id, coalesce(lo.po_no, lo.label) AS po, lo.client, lo.project, lo.po_date,
        a.req::float AS planned_kg,
        greatest(
          (SELECT sum(coalesce(ld.kg_std, ld.kg_legacy)) FROM lg_v_dispatch ld WHERE ld.eff_lg_order_id = lo.id AND ld.dispatch_date <= ${asOn}::date),
          a.sale)::float AS disp_kg,
        ${LEGACY_STAGE} AS stage,
        ((SELECT count(*) FROM lg_planning_line l WHERE l.lg_order_id = lo.id) - coalesce(a.n, 0))::int AS dup
      FROM lg_order lo LEFT JOIN LATERAL (SELECT x.* FROM dla x WHERE x.lg_order_id = lo.id OFFSET 0) a ON TRUE
      WHERE lo.order_id IS NULL AND (lo.po_date IS NULL OR lo.po_date <= ${asOn}::date)
        -- dormant-order review (Puja 01-12): a legacy order short-closed / cancelled in the app is not pending
        AND coalesce((SELECT r.decision FROM order_status_reviews r WHERE r.scope = 'LEGACY' AND r.ref_id = lo.id ORDER BY r.id DESC LIMIT 1), 'LIVE') = 'LIVE'`).catch((e) => {
      console.error('[pending orders] legacy', e);
      return [];
    }),
  ]);

  const asOnMs = Date.parse(asOn);
  const rows: PendingOrderRow[] = [];
  for (const r of app) {
    const usesLegacy = !(r.planned_kg && r.planned_kg > 0) && (r.lg_planned_kg ?? 0) > 0;
    const planned = usesLegacy ? (r.lg_planned_kg ?? 0) : (r.planned_kg ?? 0);
    const out = Math.max(r.disp_kg ?? 0, r.lg_disp_kg ?? 0);
    const ex = executedOf({ tallyFrom, tallyKg: r.tally_kg, preTallyOutKg: r.pre_kg, outKg: out, unweighedLines: r.unweighed });
    const disp = ex.kg;
    const balance = Math.max(0, planned - disp);
    const due = r.due ? r.due.toISOString().slice(0, 10) : null;
    rows.push({
      key: `app${r.id}`,
      source: r.lg_planned_kg || r.lg_disp_kg ? 'App + legacy' : 'App',
      orderId: r.id,
      po: r.po,
      client: r.client,
      project: r.project,
      poDate: r.po_date.toISOString().slice(0, 10),
      plannedMt: planned / 1000,
      dispatchedMt: disp / 1000,
      executedSource: ex.label,
      executedValue: tallyFrom ? (r.tally_value ?? 0) : null,
      outMt: out / 1000,
      balanceMt: balance / 1000,
      stage: r.stage,
      deliveryDate: due,
      daysOverdue: due && balance > 0.5 && Date.parse(due) < asOnMs ? Math.round((asOnMs - Date.parse(due)) / 86400000) : null,
      duplicateLines: r.dup,
    });
  }
  for (const r of legacy) {
    const planned = r.planned_kg ?? 0;
    const disp = r.disp_kg ?? 0;
    rows.push({
      key: `lg${r.id}`,
      source: 'Legacy',
      orderId: null,
      po: r.po,
      client: r.client,
      project: r.project,
      poDate: r.po_date ? r.po_date.toISOString().slice(0, 10) : null,
      plannedMt: planned / 1000,
      dispatchedMt: disp / 1000,
      executedSource: 'Legacy sheet (not linked to an app order)',
      executedValue: null,
      outMt: disp / 1000,
      balanceMt: Math.max(0, planned - disp) / 1000,
      stage: r.stage ?? (planned > 0 ? '–' : 'No planning'),
      deliveryDate: null,
      daysOverdue: null,
      duplicateLines: r.dup,
    });
  }
  const done = (r: PendingOrderRow) => r.balanceMt <= 0.0005 && r.plannedMt > 0;
  return rows
    .filter((r) => includeCompleted || (!done(r) && !['Closed', 'Billed', 'Dispatched'].includes(r.stage)))
    .sort((a, b) => (b.daysOverdue ?? -1) - (a.daysOverdue ?? -1) || b.balanceMt - a.balanceMt);
}
