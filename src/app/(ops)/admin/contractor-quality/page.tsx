import { pageRequires } from '@/lib/useCanEdit';
import { ContractorQualityPage } from '@/modules/vendor/ui/ContractorQualityPage';

export const metadata = { title: 'Contractor quality · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <ContractorQualityPage role={await pageRequires('vendors.view')} />;
}
