import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { PurchasePage } from '@/modules/orderExec/ui/Pages';
import { TallyPoOutstandingCard } from '@/modules/finance/ui/TallyCards';
import { PurchaseExtras } from '@/modules/purchaseExtras/ui/PurchaseExtras';

export const metadata = { title: 'RM Purchase Plan · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ x?: string }> }) {
  const role = await currentRole();
  const { x } = await searchParams;
  return (
    <div className="flex flex-col gap-4">
      <PurchasePage role={role} />
      {can(role, 'purchasePlan.view') && <PurchaseExtras key={x ?? 'deliveries'} role={role} tab={x ?? null} />}
      {can(role, 'purchasePlan.view') && <TallyPoOutstandingCard money={can(role, 'money.view')} />}
    </div>
  );
}
