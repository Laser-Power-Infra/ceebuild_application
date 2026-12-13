import { OrderRebuildPage } from '@/modules/orders/ui/OrderRebuildPage';

export const metadata = { title: 'Order Rebuild · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const id = Number(sp.order);
  return <OrderRebuildPage orderId={Number.isInteger(id) && id > 0 ? id : undefined} />;
}
