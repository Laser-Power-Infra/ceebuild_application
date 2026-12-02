import { pageRequires } from '@/lib/useCanEdit';
import { CapexPage } from '@/modules/admin/ui/AssetPages';

export const metadata = { title: 'Capex proposals · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('capex.view');
  return <CapexPage />;
}
