import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { lotTestManualAction } from '@/app/actions/factory';
import { LotTestManualPage } from '@/modules/factory/ui/LotTestManualPage';

export const metadata = { title: 'Lot Test Manual · Ceebuild' };

export default async function Page() {
  const role = await currentRole();
  // Same argument as the screen's own reload: editors also get the inactive steps.
  return <LotTestManualPage role={role} initial={await lotTestManualAction(can(role, 'settings.edit'))} />;
}
