import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { PurchasePage } from '@/modules/orderExec/ui/Pages';
import { TallyPoOutstandingCard } from '@/modules/finance/ui/TallyCards';

export const metadata = { title: 'Purchase · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const role = await currentRole();
  return (
    <div className="flex flex-col gap-4">
      <PurchasePage role={role} />
      {can(role, 'po.view') && <TallyPoOutstandingCard money={can(role, 'money.view')} />}
    </div>
  );
}
