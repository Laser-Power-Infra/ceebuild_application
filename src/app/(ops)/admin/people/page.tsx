import { pageRequires } from '@/lib/useCanEdit';
import { PeoplePage } from '@/modules/admin/ui/MasterPages';
import { can } from '@/lib/auth/permissions';

export const metadata = { title: 'People master · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const role = await pageRequires('people.view');
  return <PeoplePage canEdit={can(role, 'people.edit')} canMaintain={can(role, 'people.maintain')} />;
}
