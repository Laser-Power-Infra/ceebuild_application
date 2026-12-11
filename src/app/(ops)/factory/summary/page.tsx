import { pageRequires } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { prisma } from '@/lib/prisma';
import { summaryData } from '@/modules/satya/server/summary';
import { startNowTile } from '@/modules/satya/server/openStock';
import { runInspectionTriggers } from '@/modules/satya/server/triggers';
import { SatyaTabs } from '@/modules/satya/ui/SatyaTabs';
import { SummaryPage } from '@/modules/satya/ui/SummaryPage';
import { TemplateHeader } from '@/components/ui/templateF';
import { FACTORY_SCREENS } from '@/lib/ui/factoryScreens';
import { fixHref } from '@/lib/ui/fixHref';
import { parseWorksOrderNo, worksOrderNo } from '@/lib/orders/worksOrder';

export const metadata = { title: 'Factory Summary · Ceebuild' };
export const dynamic = 'force-dynamic';

const S = FACTORY_SCREENS['SAT-01'];

/** Satya's app – Summary (template SAT-01, spec 7A): landing page of the Production role. Old route /production/summary redirects here. */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const role = await pageRequires('production.view');
  const sp = await searchParams;
  // Rule 241 (Puja 11-12-2026): the order by its works order no. (?order=29 or ?order=WO-29), never its client PO.
  const orderId = parseWorksOrderNo(sp.order) ?? (Number(sp.order) || null);
  // Inspection trigger (idempotent; auto-send OFF = logged only). Also run by n8n /api/n8n/production-triggers.
  if (can(role, 'production.edit')) await runInspectionTriggers('system (Summary page)').catch((e) => console.error('[satya] triggers', e));
  const [data, order, startNow] = await Promise.all([summaryData(role), orderId ? prisma.order.findUnique({ where: { id: orderId }, select: { id: true } }) : null, startNowTile()]);
  return (
    <div className="space-y-4 p-3 sm:p-4">
      <SatyaTabs active="summary" orderId={orderId} orderLabel={order ? worksOrderNo(order.id) : null} />
      <TemplateHeader screen={S.id} title={S.title} sub="Stock tile tree → section list · order progress · inspection triggers" help={S.help} />
      <SummaryPage data={data} startNow={startNow} approvalsHref={fixHref(role, '/approvals')} />
    </div>
  );
}
