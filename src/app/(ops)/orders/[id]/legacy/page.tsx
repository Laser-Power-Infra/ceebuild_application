import { isAdminRole } from '@/lib/auth/session';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { currentRole } from '@/lib/useCanEdit';
import { orderHistoryCounts } from '@/modules/legacy/server/history';
import { OrderLegacyHistory } from '@/modules/legacy/ui/OrderLegacyHistory';

export const metadata = { title: 'Legacy history · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const order = await prisma.order.findUnique({ where: { id: n }, select: { id: true, poNumber: true } });
  if (!order) notFound();
  const [counts, role] = await Promise.all([orderHistoryCounts(order.id), currentRole()]);
  return <OrderLegacyHistory orderId={order.id} poNumber={order.poNumber} counts={counts} isAdmin={isAdminRole(role)} />;
}
