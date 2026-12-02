import { pageRequires } from '@/lib/useCanEdit';
import { IntegrationsPage } from '@/modules/admin/ui/VaultPages';

export const metadata = { title: 'Integrations · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('users.manage');
  return <IntegrationsPage />;
}
