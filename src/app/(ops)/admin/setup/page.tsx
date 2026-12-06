import { isAdminRole } from '@/lib/auth/session';
import { pageRequires } from '@/lib/useCanEdit';
import { SetupItemsPage } from '@/modules/setupItems/ui/SetupItemsPage';

export const metadata = { title: 'Setup Checklist · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const role = await pageRequires('logs.view');
  return <SetupItemsPage isAdmin={isAdminRole(role)} />;
}
