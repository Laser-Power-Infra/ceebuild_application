import { pageRequires } from '@/lib/useCanEdit';
import { AssetsPage } from '@/modules/admin/ui/AssetPages';
import { can } from '@/lib/auth/permissions';

export const metadata = { title: 'Asset register · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const role = await pageRequires('assets.view');
  return <AssetsPage canEdit={can(role, 'assets.edit')} money={can(role, 'money.view')} />;
}
