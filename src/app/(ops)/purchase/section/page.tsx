import { currentRole } from '@/lib/useCanEdit';
import { PurchaseSection } from '@/modules/purchase/ui/PurchaseSection';

export const metadata = { title: 'Purchase section · Ceebuild' };
export const dynamic = 'force-dynamic';

// Purchase section (Puja 05-12-2026) on its own page – the stock section /purchase stays as it was.
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const role = await currentRole();
  return <PurchaseSection sp={await searchParams} role={role} />;
}
