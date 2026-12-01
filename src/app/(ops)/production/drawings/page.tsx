import { currentRole } from '@/lib/useCanEdit';
import { PartDrawingsPage } from '@/modules/drawingmap/ui/PartDrawingsPage';

export const metadata = { title: 'Part & approved drawings · Ceebuild' };

export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const sp = await searchParams;
  return <PartDrawingsPage role={await currentRole()} initialOrderId={Number(sp.order) || null} />;
}
