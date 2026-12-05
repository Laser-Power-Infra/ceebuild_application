import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { can } from '@/lib/auth/permissions';
import { getSessionUser } from '@/lib/auth/server';

/**
 * The client's PO copy of an order (latest PO document on the order), behind one stable link
 * used wherever the client / PO is shown:  /api/orders/<orderId>/po-copy
 * The PO copy carries PO values and rates: only roles with po.view (not Production).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser().catch(() => null);
  if (!user) return NextResponse.json({ error: 'Sign in to view the PO copy' }, { status: 401 });
  if (!can(user.role, 'po.view')) return NextResponse.json({ error: 'Your role cannot view the client PO copy' }, { status: 403 });
  const { id } = await params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId) || orderId <= 0) return NextResponse.json({ error: 'Invalid order id' }, { status: 400 });
  const doc = await prisma.orderDocument.findFirst({
    where: { orderId, kind: 'PO', s3Key: { not: null } },
    orderBy: { id: 'desc' },
    select: { s3Key: true },
  });
  if (!doc?.s3Key) {
    return new NextResponse('No PO copy is attached to this order yet. Attach it under the order\'s PO details tab.', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  // Relative Location: behind the server's proxy req.url carries the container's internal host.
  return new Response(null, { status: 302, headers: { Location: `/api/attachments/${encodeURIComponent(doc.s3Key)}`, 'Cache-Control': 'no-store' } });
}
