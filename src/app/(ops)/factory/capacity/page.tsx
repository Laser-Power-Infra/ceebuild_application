import { currentRole } from '@/lib/useCanEdit';
import { CapacityPage } from '@/modules/factory/ui/CapacityPage';

export const metadata = { title: 'Machine capacity by section · Ceebuild' };

export default async function Page() {
  return <CapacityPage role={await currentRole()} />;
}
