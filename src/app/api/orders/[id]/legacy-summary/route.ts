import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth/server';
import { getRegisterForOrder } from '@/modules/register/server/query';

/**
 * Read-only JSON (Puja 21-12-2026: "qty ready + indents from legacy data"): an order's migrated planning register
 * (legacy, source REGISTER_2811: planning lots, marks, process done, old indent nos.) next to the app's own indents
 * (all statuses, incl. LEGACY), production entries per mark + operation and dispatched pieces per mark.
 * Admin / Management only. Nothing is written.
 *   /api/orders/<orderId>/legacy-summary
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(['Admin', 'Management']);
  if (auth.error) return auth.error;
  const orderId = Number((await params).id);
  if (!Number.isInteger(orderId) || orderId <= 0) return NextResponse.json({ error: 'Invalid order id' }, { status: 400 });
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, client: true } });
  if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });

  const [register, indents, production, dispatched] = await Promise.all([
    getRegisterForOrder(orderId),
    prisma.rmIndent.findMany({
      where: { orderId },
      orderBy: { id: 'asc' },
      select: {
        id: true, indentNo: true, kind: true, strategy: true, status: true, totalBars: true, totalWtKg: true, remarks: true,
        issuedAt: true, createdByName: true,
        lines: { select: { sectionKey: true, sectionLabel: true, barLengthMm: true, lineType: true, forMark: true, piecesPerBar: true, bars: true, wtKg: true, orderedToKind: true, orderedToName: true, orderRef: true } },
      },
    }),
    prisma.productionEntry.groupBy({ by: ['markNo', 'operation'], where: { orderId }, _sum: { pieces: true } }),
    prisma.dispatchLine.groupBy({ by: ['markNo'], where: { dispatch: { orderId } }, _sum: { pieces: true } }),
  ]);

  // Legacy store (lg_*): orders linked to this app order (or found by ?q= text), their planning lines with stage
  // (lg_v_order_stage) and the old indent lines (CIND) against those planning lines.
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 60);
  const like = q ? `%${q}%` : null;
  const lgOrders = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT id, po_no, label, client, state, project, order_id, link_status, planning_nos, planning_lines, dispatch_lines
    FROM lg_order WHERE order_id = ${orderId} OR (${like}::text IS NOT NULL AND (label ILIKE ${like} OR po_no ILIKE ${like} OR coalesce(client,'') ILIKE ${like} OR coalesce(project,'') ILIKE ${like}))
    ORDER BY id LIMIT 200`.catch(() => []);
  const lgIds = lgOrders.map((o) => Number(o.id));
  const lgStage = lgIds.length
    ? await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT s.lg_row_id::text AS row_id, s.planning_no, s.lg_order_id, s.order_label, s.mark_no, s.finish, s.req_pcs::float, s.req_kg_std::float,
          s.cut_pcs::float, s.packed_pcs::float, s.gal_out_pcs::float, s.gal_in_pcs::float, s.seg_pcs::float, s.sale_pcs::float, s.bal_to_dispatch_pcs::float, s.stage,
          (SELECT json_agg(json_build_object('p', pp.process, 'pcs', pp.done_pcs::float, 'raw', pp.pcs_raw) ORDER BY pp.seq) FROM lg_production_progress pp WHERE pp.planning_lg_row_id = s.lg_row_id) AS progress
        FROM lg_v_order_stage s WHERE s.lg_order_id = ANY(${lgIds}::int[]) ORDER BY s.planning_no, s.lg_row_id`.catch((e) => [{ error: String(e) }])
    : [];
  const lgIndents = lgIds.length
    ? await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT il.id, i.indent_no, i.status, il.stock_category, il.indent_raw, il.planning_lg_row_id::text AS row_id, il.section_key, il.rm_order_length_mm::float,
          il.rm_order_kg::float, il.order_pcs::float, il.rm_received_kg::float, il.supplier_raw, il.po_no, il.received_date
        FROM lg_indent_line il LEFT JOIN lg_indent i ON i.id = il.indent_id
        WHERE il.planning_lg_row_id IN (SELECT pl.lg_row_id FROM lg_planning_line pl WHERE pl.lg_order_id = ANY(${lgIds}::int[]))
        ORDER BY i.indent_no, il.id`.catch((e) => [{ error: String(e) }])
    : [];

  // ?stock=1: the stock-first view of the order (store stock / offcuts / cut pieces that fit its open marks, by the
  // open-stock match rules) – a preview only, nothing allocated.
  const sp = new URL(req.url).searchParams;
  const stock = sp.get('stock')
    ? await (await import('@/modules/rm/server/stockFirst')).stockFirstPreview(orderId, sp.get('plan') ?? 'COMMON', auth.user).catch((e) => ({ error: String(e) }))
    : null;

  return NextResponse.json(
    {
      order,
      stock,
      legacy: { orders: lgOrders, stage: lgStage, indents: lgIndents },
      register,
      indents: indents.map((i) => ({ ...i, totalWtKg: Number(i.totalWtKg), lines: i.lines.map((l) => ({ ...l, wtKg: l.wtKg === null ? null : Number(l.wtKg) })) })),
      production: production.map((p) => ({ markNo: p.markNo, operation: p.operation, pieces: p._sum.pieces ?? 0 })),
      dispatched: dispatched.map((d) => ({ markNo: d.markNo, pieces: d._sum.pieces ?? 0 })),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
