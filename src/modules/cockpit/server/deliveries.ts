import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { fabBalanceKgOf, forecastCompletion, ymd, addDays, type ForecastSettings } from '@/lib/cockpit/forecast';
import { CLIENT_LABEL_SQL, ORDER_STATS, STATUS_SQL } from '@/modules/orders/server/query';
import { ORDER_METRICS } from '@/modules/overview/server/query';
import { CLOSED_STATUSES } from '@/modules/orders/columns';
import type { DeliveryRisk } from '../types';

const sql = Prisma.sql;

interface Row {
  id: number;
  po: string;
  client: string | null;
  status: string;
  due: Date | null;
  ordered_kg: number | null;
  cut_kg: number | null;
  galv_kg: number | null;
  insp_kg: number | null;
  disp_kg: number | null;
  galv: boolean;
  insp_required: boolean;
  rm_received: boolean;
  indent_id: number | null;
  indent_kg: number | null;
  received_kg: number | null;
  promised: Date | null;
}

interface DiRow {
  id: number;
  order_id: number;
  di_no: string;
  di_date: Date;
  wt_kg: number | null;
  sent_kg: number | null;
}

/**
 * Panel 3 – Deliveries at risk: every open order with a delivery due date (PO) and every open DI
 * (due = DI date + the DI alert days of Planning Settings), forecast stage by stage.
 */
export async function deliveriesAtRisk(
  cfg: ForecastSettings,
  avgDailyKg: number | null,
  galvTurnaroundDays: number | null,
  diAlertDays: number,
  today: string,
  /** includeNoDue (completion history / inspection readiness, 02-12-2026 r3): also forecast lots without a due date (status grey). */
  opts: { includeNoDue?: boolean } = {},
): Promise<{ risks: DeliveryRisk[]; noDueDate: number }> {
  const closed = Prisma.join([...CLOSED_STATUSES, 'Dispatched', 'Billed']);
  const rows = await prisma.$queryRaw<Row[]>(sql`
    SELECT x.* FROM (
      SELECT o.id, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client, ${STATUS_SQL} AS status, o.delivery_due AS due,
        m.ordered_kg::float AS ordered_kg, m.cut_kg::float AS cut_kg, m.galv_kg::float AS galv_kg, m.insp_kg::float AS insp_kg, s.disp_wt::float AS disp_kg,
        (coalesce(btrim(o.galv_spec), '') <> ''
          OR EXISTS (SELECT 1 FROM galv_challans g WHERE g.order_id = o.id)
          OR EXISTS (SELECT 1 FROM order_po_lines pl WHERE pl.order_id = o.id AND pl.description ~* '(galv|hdg|\\mGI\\M)')
          OR EXISTS (SELECT 1 FROM "iteam-table" i WHERE i.docket_no_qtn_no = d.docket_no_qtn_no AND i.finish = 'HDG')) AS galv,
        NOT (coalesce(o.inspection, '') ~* '^\\s*(no|nil|not required|none)') AS insp_required,
        s.rm_received,
        ri.id AS indent_id, ri.total_wt_kg::float AS indent_kg, ri.supplier_promised_date AS promised,
        (SELECT sum(coalesce(l.wt_kg, 0)) FROM rm_receipts rr JOIN rm_receipt_lots l ON l.receipt_id = rr.id
           WHERE rr.order_id = o.id AND (ri.id IS NULL OR rr.indent_id = ri.id OR rr.indent_id IS NULL))::float AS received_kg
      FROM orders o JOIN "docket-party-name" d ON d.id = o.docket_id ${ORDER_STATS} ${ORDER_METRICS}
      LEFT JOIN LATERAL (SELECT r.id, r.total_wt_kg, r.supplier_promised_date FROM rm_indents r
                         WHERE r.order_id = o.id AND r.status = 'ISSUED' ORDER BY r.id DESC LIMIT 1) ri ON TRUE
      WHERE o.cancel_status IS NULL AND NOT o.on_hold
    ) x WHERE x.status NOT IN (${closed})`);

  const ids = rows.map((r) => r.id);
  const dis = ids.length
    ? await prisma.$queryRaw<DiRow[]>(sql`
        SELECT x.id, x.order_id, x.di_no, x.di_date, x.wt_kg::float AS wt_kg,
          (SELECT sum(d.wt_kg) FROM dispatches d WHERE d.di_id = x.id)::float AS sent_kg
        FROM dispatch_instructions x WHERE x.order_id IN (${Prisma.join(ids)})`)
    : [];

  const rolling = await import('@/modules/purchase/server/rolling').then((m) => m.expectedRmByOrder()).catch(() => new Map<number, { arrival: string; earliestStart: string; sections: string[] }>());
  // Rule 235 extended (Puja 11-12-2026): orders with a mark-wise supply record (order_mark_supply, dispatch packing lists,
  // supplied_trace) – kg made per mark = max(cut, supplied); the others keep the order-level max(cut, dispatched).
  const madeKg = ids.length ? await import('@/modules/production/server/suppliedSoFar').then((m) => m.madeKgByOrder(prisma, ids)).catch(() => new Map<number, number>()) : new Map<number, number>();
  const out: DeliveryRisk[] = [];
  let noDueDate = 0;
  for (const r of rows) {
    const ordered = r.ordered_kg ?? 0;
    const cut = Math.min(ordered, r.cut_kg ?? 0);
    const disp = r.disp_kg ?? 0;
    const balance = Math.max(0, ordered - disp);
    const fabBal = fabBalanceKgOf(ordered, cut, disp, madeKg.get(r.id));
    const galvBal = r.galv ? Math.max(0, ordered - Math.max(r.galv_kg ?? 0, disp)) : 0;
    const inspBal = r.insp_required ? Math.max(0, ordered - Math.max(r.insp_kg ?? 0, disp)) : 0;
    // RM still to come: issued indent less received; no indent, nothing received and nothing cut or
    // dispatched yet = the balance to cut (default lead). Once work has started without an app indent
    // (legacy orders), RM is taken as available.
    const started = r.rm_received || cut > 0.5 || disp > 0.5;
    const rmPending = r.indent_id ? Math.max(0, (r.indent_kg ?? 0) - (r.received_kg ?? 0)) : started ? 0 : fabBal;
    // Rolling plan (Puja 08-12-2026): sections the mill will roll – production can start the day after arrival / unloading;
    // a later supplier promised date on the indent still wins.
    const plan = rolling.get(r.id);
    const indentPromised = r.promised ? ymd(r.promised) : null;
    const promised = plan ? (indentPromised && indentPromised > plan.earliestStart ? indentPromised : plan.earliestStart) : indentPromised;
    const base = {
      rmPendingKg: rmPending,
      rmPromisedDate: promised,
      rmNote: plan && promised === plan.earliestStart ? `RM expected ${plan.arrival.split('-').reverse().join('-')} (rolling plan: ${plan.sections.join(', ')}) – earliest start ${plan.earliestStart.split('-').reverse().join('-')}` : null,
      avgDailyKg,
      galvRequired: r.galv,
      galvTurnaroundDays,
    };

    const orderDis = dis.filter((x) => x.order_id === r.id && (x.wt_kg ?? 0) - (x.sent_kg ?? 0) > 0.5);
    const lots: { key: string; lot: string; due: string | null; kg: number }[] = [];
    if (r.due || !orderDis.length) lots.push({ key: `o${r.id}`, lot: 'Full PO', due: r.due ? ymd(r.due) : null, kg: balance });
    for (const x of orderDis) lots.push({ key: `di${x.id}`, lot: `DI ${x.di_no}`, due: addDays(ymd(x.di_date), diAlertDays), kg: Math.max(0, (x.wt_kg ?? 0) - (x.sent_kg ?? 0)) });

    for (const lot of lots) {
      if (!lot.due) {
        noDueDate++;
        if (!opts.includeNoDue) continue;
      }
      if (ordered > 0 && balance <= 0.5) continue;
      const cap = (n: number) => (lot.lot === 'Full PO' ? n : Math.min(n, lot.kg));
      const f = forecastCompletion(
        {
          ...base,
          dueDate: lot.due,
          // No BOM / quoted weight yet: the whole order is still to make, weight unknown -> 1 day minimum.
          fabBalanceKg: ordered > 0 ? cap(fabBal) : 1,
          galvBalanceKg: ordered > 0 ? cap(galvBal) : r.galv ? 1 : 0,
          inspectionBalanceKg: ordered > 0 ? cap(inspBal) : r.insp_required ? 1 : 0,
          dispatchBalanceKg: ordered > 0 ? lot.kg : 1,
          rmPendingKg: ordered > 0 ? cap(rmPending) : rmPending || 1,
        },
        today,
        cfg,
      );
      out.push({
        key: `${lot.key}`,
        orderId: r.id,
        order: r.po,
        client: r.client,
        lot: lot.lot,
        due: lot.due,
        forecast: f.forecastDate,
        slipDays: f.slipDays,
        status: f.status,
        stage: f.delayingStage,
        steps: f.steps,
        indentId: r.indent_id,
        rmPromisedDate: promised,
      });
    }
  }
  const rank = { red: 0, amber: 1, green: 2, grey: 3 } as const;
  out.sort((a, b) => rank[a.status] - rank[b.status] || (b.slipDays ?? 0) - (a.slipDays ?? 0));
  return { risks: out, noDueDate };
}
