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
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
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

  return NextResponse.json(
    {
      order,
      register,
      indents: indents.map((i) => ({ ...i, totalWtKg: Number(i.totalWtKg), lines: i.lines.map((l) => ({ ...l, wtKg: l.wtKg === null ? null : Number(l.wtKg) })) })),
      production: production.map((p) => ({ markNo: p.markNo, operation: p.operation, pieces: p._sum.pieces ?? 0 })),
      dispatched: dispatched.map((d) => ({ markNo: d.markNo, pieces: d._sum.pieces ?? 0 })),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
