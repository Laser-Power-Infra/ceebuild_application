import { TallyPendingHere } from '@/modules/finance/ui/FlowPending';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { ExecutionPage } from '@/modules/registers/ui/ExecutionPage';
import { TallyEwayCard } from '@/modules/finance/ui/TallyCards';

export const metadata = { title: 'Execution registers · Ceebuild' };

/** ?view=quality (sidebar Quality section): only stage inspection, galvanising and inspection / MC. */
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string; reg?: string }> }) {
  const { view, reg } = await searchParams;
  const role = await currentRole();
  const quality = view === 'quality';
  return (
    <div className="flex flex-col gap-4">
      {!quality && <TallyPendingHere flows={['dn', 'eway']} />}
      <ExecutionPage role={role} view={quality ? 'quality' : 'all'} reg={reg ?? null} />
      {/* Dispatch: Tally e-way bills / e-invoices, read-only (billing roles; not on the Quality view). */}
      {!quality && can(role, 'billing.view') && <TallyEwayCard />}
    </div>
  );
}
