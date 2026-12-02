import { currentRole } from '@/lib/useCanEdit';
import { DormantOrdersPage } from '@/modules/orders/ui/DormantOrdersPage';

export const metadata = { title: 'Dormant open orders · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <DormantOrdersPage role={await currentRole()} />;
}
