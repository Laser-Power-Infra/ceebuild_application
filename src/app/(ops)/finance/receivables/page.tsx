import { pageRequires } from '@/lib/useCanEdit';
import { ReceivablesPage } from '@/modules/finance/ui/OutstandingPages';

export const metadata = { title: 'Receivables · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('billing.view');
  return <ReceivablesPage />;
}
