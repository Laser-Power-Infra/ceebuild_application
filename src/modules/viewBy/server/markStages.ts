// Where every mark stands, stage by stage, across all open orders (Puja 20-12-2026: "where are the other stages of
// production"). Read-only: pieces per stage from production entries, stage inspection accepted, galvanising IN and
// dispatch lines, against the latest BOM qty. A mark cut more than the BOM shows "+N" (over-made).
import { prisma } from '@/lib/prisma';

export interface MarkStageRow { order: string; orderId: number; client: string; mark: string; section: string; qty: number; cut: number; holing: number; notching: number; bending: number; welding: number; marking: number; stageOk: number; galvIn: number; dispatched: number }

export async function markStages(): Promise<MarkStageRow[]> {
  const rows = await prisma.$queryRawUnsafe<Record<string, unknown>[]>(`
    WITH up AS (SELECT DISTINCT ON (order_id) order_id, id FROM bom_uploads ORDER BY order_id, id DESC),
    bom AS (
      SELECT up.order_id, upper(btrim(p.mark_no)) AS mk, max(p.mark_no) AS mark, max(coalesce(p.section, p.section_key)) AS section, sum(coalesce(p.total_qty, 0))::int AS qty
        FROM bom_pieces p JOIN up ON up.id = p.upload_id
       WHERE coalesce(btrim(p.mark_no), '') <> '' AND NOT coalesce(p.supply_hold, false) AND (p.raw ->> 'Sale item') IS NULL
       GROUP BY 1, 2),
    pe AS (
      SELECT order_id, upper(btrim(mark_no)) AS mk,
        sum(pieces) FILTER (WHERE operation IN ('CROPPING', 'SHEARING'))::int AS cut,
        sum(pieces) FILTER (WHERE operation IN ('PUNCHING', 'DRILLING'))::int AS holing,
        sum(pieces) FILTER (WHERE operation = 'NOTCHING')::int AS notching,
        sum(pieces) FILTER (WHERE operation = 'BENDING')::int AS bending,
        sum(pieces) FILTER (WHERE operation = 'WELDING')::int AS welding,
        sum(pieces) FILTER (WHERE operation = 'NUMBERING')::int AS marking
        FROM production_entries GROUP BY 1, 2),
    si AS (SELECT order_id, upper(btrim(mark_no)) AS mk, sum(pieces_accepted)::int AS n FROM stage_inspections WHERE mark_no IS NOT NULL GROUP BY 1, 2),
    gi AS (SELECT c.order_id, upper(btrim(l.mark_no)) AS mk, sum(l.pieces)::int AS n FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id WHERE upper(c.direction) = 'IN' GROUP BY 1, 2),
    dp AS (SELECT d.order_id, upper(btrim(dl.mark_no)) AS mk, sum(dl.pieces)::int AS n FROM dispatch_lines dl JOIN dispatches d ON d.id = dl.dispatch_id GROUP BY 1, 2)
    SELECT o.po_number AS order, o.id AS order_id, coalesce(o.client, '–') AS client, b.mark, coalesce(b.section, '–') AS section, b.qty,
      coalesce(pe.cut, 0) AS cut, coalesce(pe.holing, 0) AS holing, coalesce(pe.notching, 0) AS notching, coalesce(pe.bending, 0) AS bending,
      coalesce(pe.welding, 0) AS welding, coalesce(pe.marking, 0) AS marking, coalesce(si.n, 0) AS stage_ok, coalesce(gi.n, 0) AS galv_in, coalesce(dp.n, 0) AS dispatched
      FROM bom b JOIN orders o ON o.id = b.order_id AND o.cancel_status IS NULL
      LEFT JOIN pe ON pe.order_id = b.order_id AND pe.mk = b.mk
      LEFT JOIN si ON si.order_id = b.order_id AND si.mk = b.mk
      LEFT JOIN gi ON gi.order_id = b.order_id AND gi.mk = b.mk
      LEFT JOIN dp ON dp.order_id = b.order_id AND dp.mk = b.mk
     WHERE b.qty > 0 AND coalesce(dp.n, 0) < b.qty
     ORDER BY o.po_number, b.mark
     LIMIT 3000`);
  const n = (v: unknown) => Number(v) || 0;
  return rows.map((r) => ({ order: String(r.order), orderId: n(r.order_id), client: String(r.client), mark: String(r.mark), section: String(r.section), qty: n(r.qty), cut: n(r.cut), holing: n(r.holing), notching: n(r.notching), bending: n(r.bending), welding: n(r.welding), marking: n(r.marking), stageOk: n(r.stage_ok), galvIn: n(r.galv_in), dispatched: n(r.dispatched) }));
}
