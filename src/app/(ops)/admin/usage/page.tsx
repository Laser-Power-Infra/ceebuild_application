import { pageRequires } from '@/lib/useCanEdit';
import { UsagePage } from '@/modules/admin/ui/UsagePage';

export const metadata = { title: 'Users usage report · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('usage.view');
  return <UsagePage />;
}
