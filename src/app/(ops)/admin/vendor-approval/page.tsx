import { pageRequires } from '@/lib/useCanEdit';
import { VendorApprovalPage } from '@/modules/admin/ui/MasterPages';
import { can } from '@/lib/auth/permissions';
import { VendorChecksPanel } from '@/modules/admin/ui/VendorChecksPanel';

export const metadata = { title: 'Vendor approval · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const role = await pageRequires('vendors.view');
  return (
    <div className="flex flex-col gap-4">
      <VendorApprovalPage canEdit={can(role, 'vendors.edit')} />
      <VendorChecksPanel canEdit={can(role, 'vendors.edit')} />
    </div>
  );
}
