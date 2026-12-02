import { currentRole } from '@/lib/useCanEdit';
import { PackingListsPage } from '@/modules/packing/ui/PackingListsPage';

export const metadata = { title: 'Packing & weight lists · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const sp = await searchParams;
  return <PackingListsPage role={await currentRole()} initialOrderId={Number(sp.order) || null} />;
}
