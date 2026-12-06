import { Suspense } from 'react';
import { currentRole } from '@/lib/useCanEdit';
import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { TallyDataPage } from '@/modules/finance/ui/TallyDataPage';

export const metadata = { title: 'Tally Imports · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ table?: string; id?: string }> }) {
  // Puja 06-12-2026: Tally imports are Admin only (Admin > Data imports); Accounts pages show the Tally data line.
  // A gap line's link to one Tally voucher (?table=&id=) still opens read-only for the billing / accounts roles.
  const sp = await searchParams;
  const role = await currentRole();
  const oneRecord = !!sp.table && !!sp.id && can(role, 'billing.view');
  if (!isAdminRole(role) && !oneRecord) return <p className="p-4 text-sm text-slate-600">Tally data imports are for Admin only. Each Accounts page shows the period covered and the last import under its title.</p>;
  return (
    <Suspense>
      <TallyDataPage />
    </Suspense>
  );
}
