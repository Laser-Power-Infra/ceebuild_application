import { currentRole } from '@/lib/useCanEdit';
import { DimensionChecksPage } from '@/modules/factory/ui/DimensionChecksPage';

export const metadata = { title: 'Random dimension checks · Ceebuild' };

export default async function Page() {
  return <DimensionChecksPage role={await currentRole()} />;
}
