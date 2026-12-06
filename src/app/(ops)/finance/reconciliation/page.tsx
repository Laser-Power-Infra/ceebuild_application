import { TallyFreshLine } from '@/modules/finance/ui/TallyFreshLine';
import { isAdminRole } from '@/lib/auth/session';
import { pageRequires } from '@/lib/useCanEdit';
import { ReconciliationPage } from '@/modules/finance/ui/ReconciliationPage';

export const metadata = { title: 'Reconciliation · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const role = await pageRequires('billing.view');
  return <ReconciliationPage isAdmin={isAdminRole(role)} tallyLine={<TallyFreshLine />} />;
}
