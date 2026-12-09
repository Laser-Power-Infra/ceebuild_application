import { currentRole } from '@/lib/useCanEdit';
import { capacityBandsAction } from '@/app/actions/factory';
import { CapacityPage } from '@/modules/factory/ui/CapacityPage';

export const metadata = { title: 'Machine capacity by section · Ceebuild' };

export default async function Page() {
  const [role, initial] = await Promise.all([currentRole(), capacityBandsAction()]);
  return <CapacityPage role={role} initial={initial} />;
}
