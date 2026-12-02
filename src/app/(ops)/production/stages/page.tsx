import { pageRequires } from '@/lib/useCanEdit';
import { prisma } from '@/lib/prisma';
import { productionData } from '@/modules/satya/server/stages';
import { SatyaTabs } from '@/modules/satya/ui/SatyaTabs';
import { ProductionStagesPage } from '@/modules/satya/ui/ProductionStagesPage';

export const metadata = { title: 'Production stages · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Satya's app – Production tab (spec 7A): stage pipeline, plan a stage, machines today, needs attention. */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const role = await pageRequires('production.view');
  const sp = await searchParams;
  const orderId = Number(sp.order) || null;
  const [data, order] = await Promise.all([productionData(role, orderId), orderId ? prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } }) : null]);
  return (
    <div className="space-y-4 p-4">
      <SatyaTabs active="production" orderId={orderId} orderLabel={order?.poNumber ?? null} />
      <ProductionStagesPage data={data} orderId={orderId} />
    </div>
  );
}
