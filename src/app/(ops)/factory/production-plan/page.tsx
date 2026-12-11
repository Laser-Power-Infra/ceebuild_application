import Link from 'next/link';
import { currentRole, pageRequires } from '@/lib/useCanEdit';
import { DailyPlanPage } from '@/modules/production/ui/DailyPlanPage';
import { cardJobContextAction, entryMachinesAction, listExceptionsAction, listPlansAction, lotsAwaitingDecisionAction, planOptionsAction } from '@/app/actions/dailyPlan';
import { masterPlanAction } from '@/app/actions/orderExec';
import { shopMachinePlanAction } from '@/app/actions/production';
import { nextWorkingDay } from '@/lib/planning/receiptPlan';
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
import { machineTypeBoard } from '@/modules/production/server/machineTypes';
import { readCutFilter, withCutFilter } from '@/lib/factory/cutFilter';
import { CuttingReviewPage } from '@/modules/production/ui/CuttingReviewPage';
import { cuttingReviewDataAction } from '@/app/actions/cuttingReview';
import { rolesWith } from '@/lib/auth/permissions';
import { fixHref } from '@/lib/ui/fixHref';
import { isAdminRole } from '@/lib/auth/session';

export const metadata = { title: 'Production plan & machines · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Production plan & machines (Puja 08-12-2026, Factory menu Part A/B): one page instead of Release cards, Master
 * production plan, Machine plan – next 5 days, Machine plan, Section release, BOM & drawings (orders) and RM receipt &
 * cutting plan. The old routes redirect here with their tab; the existing screens are reused as the tabs.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; step?: string; order?: string; mark?: string; type?: string; f?: string; ok?: string; err?: string; fsec?: string; flen?: string }> }) {
  await pageRequires('production.view');
  const sp = await searchParams;
  const tab = productionPlanTab(sp.tab);
  const role = await currentRole();
  // Section / cut-length filter of every cutting list (Puja 10-12-2026): fsec / flen, kept on the tab links below.
  const cut = readCutFilter(sp);
  let body: React.ReactNode;
  // The first data of every tab is read here on the server (the same read actions the screens reload with).
  if (tab === 'master') body = <MasterPlanPage role={role} initial={await masterPlanAction()} settingsHref={fixHref(role, '/admin/exec-settings')} />;
  else if (tab === 'next5') {
    let data: Awaited<ReturnType<typeof machineDayPlan>> | null = null;
    let error = '';
    const shop = shopMachinePlanAction(); // never rejects (read() returns the error)
    try {
      data = await machineDayPlan();
    } catch (e) {
      console.error('[production plan · next 5 days]', e);
      error = 'Could not build the machine plan – try again.';
    }
    body = (
      <>
        <MachineDaysPage data={data} error={error} machinesHref={fixHref(role, '/admin/machines')} settingsHref={fixHref(role, '/admin/exec-settings')} />
        <ShopPlanPage initial={await shop} />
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
  else if (tab === 'review') {
    // Backlog 3.7: the 6 am cutting review (latest run, proposals waiting, drawing tolerance per mark).
    const r = await cuttingReviewDataAction();
    body = r.success ? (
      <CuttingReviewPage initial={r.data} canRun={(rolesWith('production.edit') as string[]).includes(role)} isAdmin={isAdminRole(role)} />
    ) : (
      <p className="text-sm text-red-700">Could not load the cutting review: {r.error}</p>
    );
  }
  else {
    // Plans are made for the next working day (same date the screen opens on).
    const date = nextWorkingDay(new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10));
    const [opts, plans, machines, flags, lotFlags, jobCtx, board] = await Promise.all([
      planOptionsAction(),
      listPlansAction(date),
      entryMachinesAction(),
      listExceptionsAction(false),
      lotsAwaitingDecisionAction(),
      cardJobContextAction(),
      machineTypeBoard().catch((e) => (console.error('[orders on machines]', e), null)),
    ]);
    // Backlog 3.3: machine-type tiles, section -> machine mapping and "Release selected cards" above the release-cards
    // screen. The section filter on top of the daily plan filters the board too (its sections are in the dropdown).
    const boardRows = board ? [...board.rows.map((r) => ({ section: r.sectionLabel || r.sectionKey, lengthMm: null })), ...board.unmapped.map((u) => ({ section: u.sectionKey, lengthMm: null }))] : [];
    body = (
      <DailyPlanPage
        role={role}
        initial={{ date, opts, plans, machines, flags, lotFlags, jobCtx }}
        cut={cut}
        boardRows={boardRows}
        board={<MachineTypeBoard role={role} type={boardType(sp.type)} f={boardFilter(sp.f)} ok={sp.ok} err={sp.err} data={board} cut={cut} />}
      />
    );
  }
  return (
    <div className="space-y-3 p-3 sm:p-4">
      <div>
        <h1 className="text-lg font-semibold">Production plan &amp; machines</h1>
        <nav className="mt-2 flex flex-wrap gap-1" aria-label="Production plan tabs">
          {PRODUCTION_PLAN_TABS.map((t) => (
            <Link
              key={t.key}
              href={withCutFilter(`/factory/production-plan?tab=${t.key}`, cut)}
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
