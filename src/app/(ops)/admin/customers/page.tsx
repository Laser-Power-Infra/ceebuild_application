import { pageRequires } from '@/lib/useCanEdit';
import { CustomersPage } from '@/modules/vendor/ui/CustomersPage';

export const metadata = { title: 'Customer master · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <CustomersPage role={await pageRequires('dockets.view')} />;
}
