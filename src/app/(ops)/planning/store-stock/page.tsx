import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { StoreStockPage } from '@/modules/rm/ui/StoreStockPage';

export const metadata = { title: 'Offcut Stock · Ceebuild' };

export default async function Page() {
  const role = await currentRole();
  return <StoreStockPage canEdit={can(role, 'stock.edit')} />;
}
