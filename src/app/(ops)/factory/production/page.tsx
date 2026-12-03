import { pageRequires } from '@/lib/useCanEdit';
import { prisma } from '@/lib/prisma';
import { isPipelineStage } from '@/lib/satya/stages';
import { productionData } from '@/modules/satya/server/stages';
import { SatyaTabs } from '@/modules/satya/ui/SatyaTabs';
import { ProductionStagesPage } from '@/modules/satya/ui/ProductionStagesPage';
import { TemplateHeader } from '@/components/ui/templateF';
import { FACTORY_SCREENS } from '@/lib/ui/factoryScreens';
import { QapStageChecks } from '@/modules/qa/ui/QapStageChecks';

export const metadata = { title: 'Production – plan a stage · Ceebuild' };
export const dynamic = 'force-dynamic';

const S = FACTORY_SCREENS['SAT-02'];

/**
 * Satya's app – Production tab (template SAT-02, spec 7A): stage pipeline, plan a stage, machines today, needs attention.
 * ?stage=CUTTING opens that stage's plan (SAT-05 "Send to cutting plan"). Old route /production/stages redirects here.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string; stage?: string }> }) {
  const role = await pageRequires('production.view');
  const sp = await searchParams;
  const orderId = Number(sp.order) || null;
  const stage = isPipelineStage(sp.stage) && sp.stage !== 'READY' ? sp.stage : null;
  const [data, order] = await Promise.all([productionData(role, orderId), orderId ? prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } }) : null]);
  return (
    <div className="space-y-4 p-3 sm:p-4">
      <SatyaTabs active="production" orderId={orderId} orderLabel={order?.poNumber ?? null} />
      <TemplateHeader screen={S.id} title={S.title} sub="Stage pipeline · plan a stage · machines today · needs attention" help={S.help} notes={['Phase 2: the app will propose cards from capacity, section suitability and labour; Satya can override.']} />
      <ProductionStagesPage data={data} orderId={orderId} initialStage={stage} />
      {orderId ? (
        <QapStageChecks orderId={orderId} role={role} stage="FABRICATION" title={`QAP checks – fabrication (${order?.poNumber ?? 'order'}): cutting / drilling, fit-up, weld, dimensional`} />
      ) : (
        <p className="text-xs text-slate-500">Pick an order to record its QAP fabrication checks (per piece / joint / fab lot).</p>
      )}
    </div>
  );
}
