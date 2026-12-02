import { currentRole } from '@/lib/useCanEdit';
import { MaintenancePage } from '@/modules/factory/ui/MaintenancePage';

export const metadata = { title: 'Maintenance · Ceebuild' };

export default async function Page() {
  return <MaintenancePage role={await currentRole()} />;
}
