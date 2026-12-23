import { pageRequires } from '@/lib/useCanEdit';
import { loadOrderFacts } from '@/modules/satya/server/facts';
import { qcOverview } from '@/modules/satya/server/qc';
import { SatyaTabs } from '@/modules/satya/ui/SatyaTabs';
import { QcPage } from '@/modules/satya/ui/QcPage';
import { StageConfirmBox } from '@/modules/qa/ui/StageConfirmBox';
import { can } from '@/lib/auth/permissions';
import { parseWorksOrderNo, worksOrderNo } from '@/lib/orders/worksOrder';

export const metadata = { title: 'QC · Factory · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Satya's app – QC tab (spec 7A; template SAT-04 /factory/qc, was /production/qc). */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const role = await pageRequires('production.view');
  const sp = await searchParams;
  // Rule 241 (Puja 11-12-2026): the order by its works order no. only (?order=29 or ?order=WO-29) – no PO / party sent.
  const orderId = parseWorksOrderNo(sp.order) ?? (Number(sp.order) || null);
  const [orders, overview] = await Promise.all([loadOrderFacts().then((l) => l.map((o) => ({ id: o.orderId }))), qcOverview(orderId)]);
  const label = orderId && orders.some((o) => o.id === orderId) ? worksOrderNo(orderId) : null;
  return (
    <div className="space-y-4 p-4">
      <SatyaTabs active="qc" orderId={orderId} orderLabel={label} />
      <QcPage role={role} orderId={orderId} orders={orders} overview={overview} />
      {/* Puja 23-12-2026: production entries without a stage record – confirmed by the checker in one go. */}
      <StageConfirmBox canEdit={can(role, 'qa.edit')} />
    </div>
  );
}
