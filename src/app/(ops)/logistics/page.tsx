import { currentRole } from '@/lib/useCanEdit';
import { LogisticsPage } from '@/modules/orderExec/ui/Pages';

export const metadata = { title: 'Vehicle Indents · Ceebuild' };
export const dynamic = 'force-dynamic';

/** LOG-01 (UI templates rev 1): /logistics. The old /execution/logistics redirects here. */
export default async function Page() {
  return <LogisticsPage role={await currentRole()} />;
}
