import { pageRequires } from '@/lib/useCanEdit';
import { SettingsPage } from '@/modules/admin/ui/SettingsPage';

export const metadata = { title: 'Admin settings · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('users.manage');
  return <SettingsPage />;
}
