import { pageRequires } from '@/lib/useCanEdit';
import { CompanyPage } from '@/modules/admin/ui/MasterPages';

export const metadata = { title: 'Company profile · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const role = await pageRequires('admin.view');
  return <CompanyPage canEdit={role === 'Admin'} />;
}
