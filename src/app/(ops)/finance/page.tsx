import { TallyFreshLine } from '@/modules/finance/ui/TallyFreshLine';
import { pageRequires } from '@/lib/useCanEdit';
import { FinanceOverviewPage } from '@/modules/finance/ui/FinanceOverviewPage';

export const metadata = { title: 'Profitability · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('money.view');
  return <FinanceOverviewPage tallyLine={<TallyFreshLine />} />;
}
