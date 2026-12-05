import { Suspense } from 'react';
import { pageRequires } from '@/lib/useCanEdit';
import { TallyDataPage } from '@/modules/finance/ui/TallyDataPage';

export const metadata = { title: 'Tally Imports · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('billing.view');
  return (
    <Suspense>
      <TallyDataPage />
    </Suspense>
  );
}
