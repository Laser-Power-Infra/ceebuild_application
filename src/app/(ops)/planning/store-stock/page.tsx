import { isAdminRole } from '@/lib/auth/session';
import { StockPending } from '@/modules/finance/ui/FlowPending';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { StoreStockPage } from '@/modules/rm/ui/StoreStockPage';

export const metadata = { title: 'Offcut Stock · Ceebuild' };

export default async function Page() {
  const role = await currentRole();
  return (
    <>
      <div className="flex flex-col gap-2 px-3 pt-3">
        <StockPending />
      </div>
      <StoreStockPage canEdit={can(role, 'stock.edit')} admin={isAdminRole(role)} />
    </>
  );
}
