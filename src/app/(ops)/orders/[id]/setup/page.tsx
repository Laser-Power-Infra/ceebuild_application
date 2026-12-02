import { notFound } from 'next/navigation';
import { pageRequires } from '@/lib/useCanEdit';
import { getOrder } from '@/modules/orders/server/query';
import { OrderSetupPage } from '@/modules/orderExec/ui/OrderSetupPage';

export const metadata = { title: 'Order set-up / contract review · Ceebuild' };
export const dynamic = 'force-dynamic';

/** ORD-02 (UI templates rev 1): /orders/:id/setup – the order's contract review on its own page. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const role = await pageRequires('po.view');
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const order = await getOrder(n);
  if (!order) notFound();
  return <OrderSetupPage orderId={order.id} poNumber={order.poNumber} client={order.client} role={role} />;
}
