import { currentRole } from '@/lib/useCanEdit';
import { LotTestManualPage } from '@/modules/factory/ui/LotTestManualPage';

export const metadata = { title: 'Lot test manual · Ceebuild' };

export default async function Page() {
  return <LotTestManualPage role={await currentRole()} />;
}
