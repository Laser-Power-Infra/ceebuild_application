import { pageRequires } from '@/lib/useCanEdit';
import { VendorDetailPage } from '@/modules/vendor/ui/VendorDetailPage';

export const metadata = { title: 'Vendor · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const role = await pageRequires('vendors.view');
  const { id } = await params;
  return <VendorDetailPage role={role} id={id === 'new' ? null : Number(id)} />;
}
