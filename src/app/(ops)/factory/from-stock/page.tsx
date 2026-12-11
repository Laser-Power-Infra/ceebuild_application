import { isAdminRole } from '@/lib/auth/session';
import { pageRequires } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { openStockData } from '@/modules/satya/server/openStock';
import { OpenStockPage } from '@/modules/satya/ui/OpenStockPage';
import { SatyaTabs } from '@/modules/satya/ui/SatyaTabs';
import { TemplateHeader } from '@/components/ui/templateF';
import { FACTORY_SCREENS } from '@/lib/ui/factoryScreens';
import { LineWiseApproval } from '@/modules/tmpl/ui/LineWiseApproval';
import { fixHref } from '@/lib/ui/fixHref';

export const metadata = { title: 'Start from Stock · Ceebuild' };
export const dynamic = 'force-dynamic';

const S = FACTORY_SCREENS['SAT-05'];

/** Can start now from stock (template SAT-05, spec 7D, Puja 02-12-2026). Old route /production/open-stock redirects here. */
export default async function Page() {
  const role = await pageRequires('stock.view');
  const data = await openStockData();
  return (
    <div className="space-y-4 p-3 sm:p-4">
      {can(role, 'production.view') && <SatyaTabs active="from-stock" />}
      <TemplateHeader screen={S.id} title={S.title} sub="Open (free) stock matched to open orders' uncovered BOM pieces" help={S.help} notes={S.notes} />
      {isAdminRole(role) && <LineWiseApproval lines={data.pending.filter((p) => p.status === 'PENDING')} />}
      <OpenStockPage data={data} canEdit={can(role, 'stock.edit')} approvalsHref={fixHref(role, '/approvals')} />
    </div>
  );
}
