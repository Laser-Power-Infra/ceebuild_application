import { pageRequires } from '@/lib/useCanEdit';
import { PageAccessPage } from '@/modules/admin/ui/PageAccessPage';

export const metadata = { title: 'Page access · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Page access per person (Puja 24-12-2026, like the Armouring dashboard's /dev/access): Admin only. */
export default async function Page() {
  await pageRequires('users.manage');
  return <PageAccessPage />;
}
