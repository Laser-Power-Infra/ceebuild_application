import { isAdminRole } from '@/lib/auth/session';
import { TallyPendingHere } from '@/modules/finance/ui/FlowPending';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { OutsideJobPage } from '@/modules/outsideJob/ui/OutsideJobPage';
import { EntryLog } from '@/components/hub/EntryLog';
import { jobWorkLog } from '@/modules/registers/server/entryLogs';
import { factoryLogRow } from '@/lib/orders/worksOrder';

// Outside job work (threading at G.M. Dalui, Puja 01-12-2026).
export const metadata = { title: 'Outside job work · Ceebuild' };

export default async function Page() {
  const role = await currentRole();
  const rows = await jobWorkLog().catch(() => []);
  return (
    <>
      <div className="flex flex-col gap-2 px-3 pt-3">
        <TallyPendingHere flows={['jwout']} />
      </div>
      <OutsideJobPage canEdit={can(role, 'production.edit')} admin={isAdminRole(role)} />
      <section className="m-3 rounded-lg border border-slate-200 bg-white p-3">
        <h2 className="mb-2 text-sm font-bold">Entries done and what the app mapped them to – job work</h2>
        {/* Rule 241 (Puja 11-12-2026): the order is its works order no. on this factory screen. */}
        <EntryLog rows={rows.map((r) => factoryLogRow(r))} admin={false} />
      </section>
    </>
  );
}
