import { pageRequires } from '@/lib/useCanEdit';
import { TallyCoverageView } from '@/modules/finance/ui/TallyCards';

export const metadata = { title: 'Tally data coverage · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Per Tally report: what the app holds, from / to, last load run and why a report is missing (money roles). */
export default async function Page() {
  await pageRequires('money.view');
  return <TallyCoverageView />;
}
