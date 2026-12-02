import { pageRequires } from '@/lib/useCanEdit';
import { loadOrderFacts } from '@/modules/satya/server/facts';
import { SatyaTabs } from '@/modules/satya/ui/SatyaTabs';
import { QcPage } from '@/modules/satya/ui/QcPage';

export const metadata = { title: 'QC · Production · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Satya's app – QC tab (spec 7A): the existing QA screens with an order filter. */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const role = await pageRequires('production.view');
  const sp = await searchParams;
  const orderId = Number(sp.order) || null;
  const orders = (await loadOrderFacts()).map((o) => ({ id: o.orderId, poNumber: o.poNumber, party: o.party }));
  const label = orders.find((o) => o.id === orderId)?.poNumber ?? null;
  return (
    <div className="space-y-4 p-4">
      <SatyaTabs active="qc" orderId={orderId} orderLabel={label} />
      <QcPage role={role} orderId={orderId} orders={orders} />
    </div>
  );
}
