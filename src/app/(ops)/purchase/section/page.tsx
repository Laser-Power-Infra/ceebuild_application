import { TallyPendingHere } from '@/modules/finance/ui/FlowPending';
import { currentRole } from '@/lib/useCanEdit';
import { PurchaseSection } from '@/modules/purchase/ui/PurchaseSection';

export const metadata = { title: 'Purchase Desk · Ceebuild' };
export const dynamic = 'force-dynamic';

// Purchase section (Puja 05-12-2026) on its own page – the stock section /purchase stays as it was.
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const role = await currentRole();
  return (
    <>
      <div className="flex flex-col gap-2 px-3 pt-3">
        <TallyPendingHere flows={['po']} />
      </div>
      <PurchaseSection sp={await searchParams} role={role} />
    </>
  );
}
