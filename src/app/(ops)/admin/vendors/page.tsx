import { pageRequires } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { VendorsPage } from '@/modules/vendor/ui/VendorsPage';

export const metadata = { title: 'Vendor master · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const role = await pageRequires('vendors.view');
  return <VendorsPage role={role} money={can(role, 'money.view')} />;
}
