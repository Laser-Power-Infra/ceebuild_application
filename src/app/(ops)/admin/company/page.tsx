import { pageRequires } from '@/lib/useCanEdit';
import { CompanyPage } from '@/modules/admin/ui/MasterPages';
import { TakeoverCard } from '@/modules/finance/ui/TakeoverCard';

export const metadata = { title: 'Company profile · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const role = await pageRequires('admin.view');
  const sp = await searchParams;
  return (
    <>
      <CompanyPage canEdit={role === 'Admin'} />
      <TakeoverCard canEdit={role === 'Admin'} msg={sp.msg} err={sp.err} />
    </>
  );
}
