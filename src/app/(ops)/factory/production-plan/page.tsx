import Link from 'next/link';
import { currentRole, pageRequires } from '@/lib/useCanEdit';
import { DailyPlanPage } from '@/modules/production/ui/DailyPlanPage';
import { ShopPlanPage } from '@/modules/production/ui/ShopPlanPage';
import { MasterPlanPage } from '@/modules/orderExec/ui/Pages';
import { machineDayPlan } from '@/modules/production/server/machineDays';
import { MachineDaysPage } from '@/modules/production/ui/MachineDaysPage';
import { SectionReleasePage } from '@/modules/factory/ui/SectionReleasePage';
import { BomDrawingsView } from '@/modules/factory/ui/BomDrawingsView';
import { LotsPage } from '@/modules/rm/ui/CrossOrderPages';
import { PRODUCTION_PLAN_TABS, productionPlanTab } from '@/lib/factory/productionPlanTabs';
import { boardFilter, boardType } from '@/lib/factory/machineTypeBoard';
import { MachineTypeBoard } from '@/modules/production/ui/MachineTypeBoard';

export const metadata = { title: 'Production plan & machines · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Production plan & machines (Puja 08-12-2026, Factory menu Part A/B): one page instead of Release cards, Master
 * production plan, Machine plan – next 5 days, Machine plan, Section release, BOM & drawings (orders) and RM receipt &
 * cutting plan. The old routes redirect here with their tab; the existing screens are reused as the tabs.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; step?: string; order?: string; mark?: string; type?: string; f?: string; ok?: string; err?: string }> }) {
  await pageRequires('production.view');
  const sp = await searchParams;
  const tab = productionPlanTab(sp.tab);
  const role = await currentRole();
  let body: React.ReactNode;
  if (tab === 'master') body = <MasterPlanPage role={role} />;
  else if (tab === 'next5') {
    let data: Awaited<ReturnType<typeof machineDayPlan>> | null = null;
    let error = '';
    try {
      data = await machineDayPlan();
    } catch (e) {
      console.error('[production plan · next 5 days]', e);
      error = 'Could not build the machine plan – try again.';
    }
    body = (
      <>
        <MachineDaysPage data={data} error={error} />
        <ShopPlanPage />
      </>
    );
  } else if (tab === 'bom')
    body = (
      <>
        <SectionReleasePage step={sp.step} order={sp.order} mark={sp.mark} />
        <BomDrawingsView />
      </>
    );
  else if (tab === 'rm') body = <LotsPage role={role} />;
  else
    // Backlog 3.3: machine-type tiles, section -> machine mapping and "Release selected cards" above the release-cards screen.
    body = (
      <>
        <MachineTypeBoard role={role} type={boardType(sp.type)} f={boardFilter(sp.f)} ok={sp.ok} err={sp.err} />
        <DailyPlanPage role={role} />
      </>
    );
  return (
    <div className="space-y-3 p-3 sm:p-4">
      <div>
        <h1 className="text-lg font-semibold">Production plan &amp; machines</h1>
        <nav className="mt-2 flex flex-wrap gap-1" aria-label="Production plan tabs">
          {PRODUCTION_PLAN_TABS.map((t) => (
            <Link
              key={t.key}
              href={`/factory/production-plan?tab=${t.key}`}
              aria-current={t.key === tab ? 'page' : undefined}
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${t.key === tab ? 'border-orange-700 bg-orange-700 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      </div>
      {body}
    </div>
  );
}
