import { currentRole } from '@/lib/useCanEdit';
import { OrderSetupListPage } from '@/modules/orderExec/ui/Pages';

export const metadata = { title: 'Order set-up / contract review · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <OrderSetupListPage role={await currentRole()} />;
}
