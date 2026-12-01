import { pageRequires } from '@/lib/useCanEdit';
import { OrderProfitView } from '@/modules/finance/ui/OrderProfitView';

export const metadata = { title: 'Order profit · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await pageRequires('money.view');
  const { id } = await params;
  return <OrderProfitView orderId={Number(id)} />;
}
