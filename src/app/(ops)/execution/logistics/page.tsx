import { currentRole } from '@/lib/useCanEdit';
import { LogisticsPage } from '@/modules/orderExec/ui/Pages';

export const metadata = { title: 'Logistics · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <LogisticsPage role={await currentRole()} />;
}
