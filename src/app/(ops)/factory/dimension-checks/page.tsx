import { currentRole } from '@/lib/useCanEdit';
import { dimensionChecksAction, dimensionFormOptionsAction } from '@/app/actions/factory';
import { DimensionChecksPage } from '@/modules/factory/ui/DimensionChecksPage';

export const metadata = { title: 'Random dimension checks · Ceebuild' };

export default async function Page() {
  const [role, rows, opts] = await Promise.all([currentRole(), dimensionChecksAction(), dimensionFormOptionsAction()]);
  return <DimensionChecksPage role={role} initial={{ rows, opts }} />;
}
