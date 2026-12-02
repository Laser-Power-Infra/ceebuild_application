import { currentRole } from '@/lib/useCanEdit';
import { MasterPlanPage } from '@/modules/orderExec/ui/Pages';

export const metadata = { title: 'Master production plan · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <MasterPlanPage role={await currentRole()} />;
}
