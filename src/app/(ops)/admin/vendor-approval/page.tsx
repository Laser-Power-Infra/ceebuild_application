import { pageRequires } from '@/lib/useCanEdit';
import { VendorApprovalPage } from '@/modules/admin/ui/MasterPages';
import { can } from '@/lib/auth/permissions';

export const metadata = { title: 'Vendor approval · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const role = await pageRequires('vendors.view');
  return <VendorApprovalPage canEdit={can(role, 'vendors.edit')} />;
}
