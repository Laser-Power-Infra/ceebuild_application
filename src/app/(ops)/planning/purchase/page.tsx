import { currentRole } from '@/lib/useCanEdit';
import { PurchasePage } from '@/modules/orderExec/ui/Pages';

export const metadata = { title: 'Purchase · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <PurchasePage role={await currentRole()} />;
}
