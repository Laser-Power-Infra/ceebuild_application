import { currentRole } from '@/lib/useCanEdit';
import { ExecSettingsPage } from '@/modules/orderExec/ui/Pages';

export const metadata = { title: 'Execution settings · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <ExecSettingsPage role={await currentRole()} />;
}
