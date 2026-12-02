import { pageRequires } from '@/lib/useCanEdit';
import { UsersPage } from '@/modules/admin/ui/UsersPage';

export const metadata = { title: 'Users, roles & access · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('users.manage');
  return <UsersPage />;
}
