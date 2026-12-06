import { isAdminRole } from '@/lib/auth/session';
import { pageRequires } from '@/lib/useCanEdit';
import { FreightReviewPage } from '@/modules/costing/ui/FreightReviewPage';

export const metadata = { title: 'Freight Master Review · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const role = await pageRequires('costing.view');
  return <FreightReviewPage isAdmin={isAdminRole(role)} />;
}
