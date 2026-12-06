import { TallyFreshLine } from '@/modules/finance/ui/TallyFreshLine';
import { pageRequires } from '@/lib/useCanEdit';
import { ReceivablesPage } from '@/modules/finance/ui/OutstandingPages';
import { TallyOrderBillingCard } from '@/modules/finance/ui/TallyCards';

export const metadata = { title: 'Receivables (Tally) · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('billing.view');
  return (
    <div className="flex flex-col gap-4">
      <ReceivablesPage tallyLine={<TallyFreshLine />} />
      <TallyOrderBillingCard />
    </div>
  );
}
