import { TallyFreshLine } from '@/modules/finance/ui/TallyFreshLine';
import { pageRequires } from '@/lib/useCanEdit';
import { PayablesPage } from '@/modules/finance/ui/OutstandingPages';

export const metadata = { title: 'Payables (Tally) · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('billing.view');
  return <PayablesPage tallyLine={<TallyFreshLine />} />;
}
