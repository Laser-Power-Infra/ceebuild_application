// "View by" (Puja 20-12-2026: office staff understand client, production thinks in mark, machine and section – let the
// user switch the parameter). One read of the work in hand at mark level for all open orders; the screen regroups it
// by client / order / mark / section without another read. Read-only; same figures whatever the grouping.
//  - BOM kg / pcs: the order's latest BOM upload (sale items and supply-hold lines left out).
//  - Made: cutting entries + approved from-stock allocations, capped at the BOM qty, × the mark's unit weight.
//  - Dispatched: app dispatch lines (pieces) × unit weight.
import { prisma } from '@/lib/prisma';

export interface WorkRow { client: string; order: string; orderId: number; mark: string; section: string; bomPcs: number; bomKg: number; madePcs: number; madeKg: number; dispatchedKg: number }

export async function workInHand(): Promise<WorkRow[]> {
  const rows = await prisma.$queryRawUnsafe<{ client: string | null; po: string; order_id: number; mark: string; section: string | null; pcs: number; kg: number; cut: number; alloc: number; disp: number }[]>(`
    WITH up AS (SELECT DISTINCT ON (order_id) order_id, id FROM bom_uploads ORDER BY order_id, id DESC),
    live AS (SELECT o.id, o.po_number, coalesce(o.client, '–') AS client FROM orders o WHERE o.cancel_status IS NULL),
    bom AS (
      SELECT up.order_id, upper(btrim(p.mark_no)) AS mk, max(p.mark_no) AS mark, max(coalesce(p.section, p.section_key)) AS section,
             sum(coalesce(p.total_qty, 0))::float AS pcs, sum(coalesce(p.total_wt_kg, 0))::float AS kg
        FROM bom_pieces p JOIN up ON up.id = p.upload_id
       WHERE coalesce(btrim(p.mark_no), '') <> '' AND NOT coalesce(p.supply_hold, false) AND (p.raw ->> 'Sale item') IS NULL
       GROUP BY 1, 2),
    cut AS (SELECT order_id, upper(btrim(mark_no)) AS mk, sum(pieces)::float AS n FROM production_entries WHERE operation IN ('CROPPING', 'SHEARING') GROUP BY 1, 2),
    al AS (SELECT order_id, upper(btrim(mark_no)) AS mk, sum(pcs)::float AS n FROM stock_allocations WHERE status = 'APPROVED' AND source_kind <> 'CUT_PIECE' GROUP BY 1, 2),
    dp AS (SELECT d.order_id, upper(btrim(dl.mark_no)) AS mk, sum(dl.pieces)::float AS n FROM dispatch_lines dl JOIN dispatches d ON d.id = dl.dispatch_id GROUP BY 1, 2)
    SELECT l.client, l.po_number AS po, l.id AS order_id, b.mark, b.section, b.pcs, b.kg,
           coalesce(c.n, 0) AS cut, coalesce(a.n, 0) AS alloc, coalesce(dp.n, 0) AS disp
      FROM bom b JOIN live l ON l.id = b.order_id
      LEFT JOIN cut c ON c.order_id = b.order_id AND c.mk = b.mk
      LEFT JOIN al a ON a.order_id = b.order_id AND a.mk = b.mk
      LEFT JOIN dp ON dp.order_id = b.order_id AND dp.mk = b.mk
     WHERE b.pcs > 0 AND coalesce(dp.n, 0) < b.pcs
     LIMIT 20000`);
  return rows.map((r) => {
    const pcs = Number(r.pcs) || 0;
    const kg = Number(r.kg) || 0;
    const uw = pcs > 0 ? kg / pcs : 0;
    const made = Math.min(pcs, (Number(r.cut) || 0) + (Number(r.alloc) || 0));
    return { client: r.client ?? '–', order: r.po, orderId: Number(r.order_id), mark: r.mark, section: r.section ?? '–', bomPcs: pcs, bomKg: kg, madePcs: made, madeKg: made * uw, dispatchedKg: Math.min(pcs, Number(r.disp) || 0) * uw };
  });
}
