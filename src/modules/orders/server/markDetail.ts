// Order page › Overview: order quantity and mark detailing (Puja 20-12-2026: "on the order page I don't see the details
// of the order qty including the mark detailing"). Read-only, one query per source, no new tables.
//  - Order lines: the PO / quotation snapshot (order_lines) – item, unit, qty, rate.
//  - Marks: the order's latest BOM upload, one row per BOM line – section, length, qty, kg, and per mark the pieces
//    cut (cutting entries + approved from-stock allocations), galvanised back (galvanising IN), accepted at stage
//    inspection, dispatched, ready in stock for the order (cut_piece_stock allocated rows still active) and balance.
import { prisma } from '@/lib/prisma';

export interface OrderLineView { item: string; uom: string | null; qty: string | null; rate: string | null }
export interface MarkRow {
  row: number; mark: string; description: string | null; section: string | null; lengthMm: number | null; qty: number; kg: number;
  cut: number; galvanised: number; accepted: number; dispatched: number; balance: number; saleItem: boolean;
}
export interface OrderMarkDetail { lines: OrderLineView[]; bom: { uploadId: number; fileName: string | null; status: string | null } | null; marks: MarkRow[]; totals: { qty: number; kg: number; cut: number; galvanised: number; dispatched: number; balance: number } }

const key = (m: unknown) => String(m ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const n = (v: unknown) => (v == null ? 0 : Number(v) || 0);

export async function orderMarkDetail(orderId: number): Promise<OrderMarkDetail> {
  const q = <T>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);
  const lines = await prisma.orderLine.findMany({ where: { orderId }, orderBy: { id: 'asc' }, select: { itemName: true, ourItemName: true, uom: true, qty: true, price: true } });
  const [up] = await q<{ id: number; file_name: string | null; status: string | null }>(`SELECT id, file_name, status FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, orderId);
  const pieces = up
    ? await q<{ row_no: number; mark_no: string; description: string | null; section: string | null; length_mm: number | null; total_qty: number; total_wt_kg: number; raw: unknown }>(
        `SELECT row_no, mark_no, description, section, length_mm, total_qty, total_wt_kg, raw FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`,
        up.id,
      )
    : [];
  const sum = async (sql: string) => new Map((await q<{ mark: string; pcs: number }>(sql, orderId)).map((r) => [key(r.mark), n(r.pcs)]));
  const [cut, fromStock, galv, acc, disp] = await Promise.all([
    sum(`SELECT mark_no AS mark, sum(pieces)::int AS pcs FROM production_entries WHERE order_id = $1 AND operation IN ('CROPPING', 'SHEARING') GROUP BY 1`),
    sum(`SELECT mark_no AS mark, sum(pcs)::int AS pcs FROM stock_allocations WHERE order_id = $1 AND status = 'APPROVED' AND source_kind <> 'CUT_PIECE' GROUP BY 1`),
    sum(`SELECT l.mark_no AS mark, sum(l.pieces)::int AS pcs FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id WHERE c.order_id = $1 AND upper(c.direction) = 'IN' GROUP BY 1`),
    sum(`SELECT mark_no AS mark, sum(pieces_accepted)::int AS pcs FROM stage_inspections WHERE order_id = $1 AND mark_no IS NOT NULL GROUP BY 1`),
    sum(`SELECT dl.mark_no AS mark, sum(dl.pieces)::int AS pcs FROM dispatch_lines dl JOIN dispatches d ON d.id = dl.dispatch_id WHERE d.order_id = $1 GROUP BY 1`),
  ]);
  // A mark repeated on several BOM lines: the per-mark figures go to its first line only (never counted twice).
  const seen = new Set<string>();
  const marks: MarkRow[] = pieces.map((p) => {
    const k = key(p.mark_no);
    const first = !seen.has(k);
    seen.add(k);
    const g = (m: Map<string, number>) => (first ? (m.get(k) ?? 0) : 0);
    const qty = n(p.total_qty);
    const dispatched = g(disp);
    const raw = JSON.stringify(p.raw ?? '').toUpperCase();
    return {
      row: n(p.row_no), mark: String(p.mark_no ?? '').trim(), description: p.description, section: p.section, lengthMm: p.length_mm == null ? null : n(p.length_mm), qty, kg: n(p.total_wt_kg),
      cut: g(cut) + g(fromStock), galvanised: g(galv), accepted: g(acc), dispatched, balance: Math.max(0, qty - dispatched), saleItem: raw.includes('SALE ITEM'),
    };
  });
  const t = (f: (m: MarkRow) => number) => marks.reduce((a, m) => a + f(m), 0);
  return {
    lines: lines.map((l) => ({ item: l.ourItemName || l.itemName || '–', uom: l.uom, qty: l.qty, rate: l.price })),
    bom: up ? { uploadId: up.id, fileName: up.file_name, status: up.status } : null,
    marks,
    totals: { qty: t((m) => m.qty), kg: Math.round(t((m) => m.kg) * 1000) / 1000, cut: t((m) => m.cut), galvanised: t((m) => m.galvanised), dispatched: t((m) => m.dispatched), balance: t((m) => m.balance) },
  };
}
