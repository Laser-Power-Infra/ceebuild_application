import 'server-only';
import { hostname } from 'os';
import type { AuthUser } from '@/lib/auth/server';
import { N8N_USER } from '@/lib/n8n';
import {
  TALLY_MAPPING_DESCRIPTION,
  TALLY_MAPPING_JOB,
  TALLY_MAPPING_LABEL,
  TALLY_MAPPING_SCHEDULE,
  TALLY_MAPPING_STEPS,
  MAPPING_MAX_PASSES_DEFAULT,
  mappingRunLine,
  mergeQueued,
  type TallyMappingStepKey,
  type TallyMappingStepResult,
} from '@/lib/finance/tallyMapping';

// Tally data mapped on arrival (rule 243, Puja 11-12-2026, "same for the Tally data too"). Called right after every
// Tally load – n8n /api/n8n/tally-import (after the response, Next `after()`), the scheduler job tally-sync-load,
// scripts/tally_import.ts, tally_from_syncdb.ts, tally_from_sqlite.ts – and by the daily catch-up job tally-mapping.
// No on/off switch: every rule-based mapping runs, each on its own (one failing never stops the others). Linked records
// are never re-matched (each mapping's own rule); AI only in the sales map and only when the caller asks (n8n load,
// capped by SALES_MAP_AI_MAX). Runs never overlap in one server: a load arriving during a run queues ONE more run.
// Each run writes one "Tally mapping run" line (scheduled_job_runs, job tally-mapping) shown on Admin › Scheduler.

export interface TallyMappingOptions {
  /** Where the run comes from: "n8n tally-import T01, T09", "tally-sync-load", a script, "daily catch-up". */
  trigger: string;
  /** Name on the links / fix records / edit_logs (default "Tally mapping (automatic)"). */
  by?: string;
  /** AI ranking of unclear sales vouchers (SALES_MAP_AI_MAX) – only on the n8n load, as before. */
  ai?: boolean;
  /** Write the run line (default on). The tally-mapping job itself passes false: the scheduler writes that row. */
  log?: boolean;
}

export interface TallyMappingRun {
  /** Another run was in progress: this one runs right after it (its line is written then). */
  queued: boolean;
  ok: boolean;
  line: string;
  steps: TallyMappingStepResult[];
  ms: number;
}

const DEFAULT_BY = 'Tally mapping (automatic)';

/** One runner per step, typed on the step keys: a step cannot be left out of the chain. */
const RUNNERS: Record<TallyMappingStepKey, (u: AuthUser, o: TallyMappingOptions) => Promise<unknown>> = {
  legacyOrders: async (u) => (await import('@/modules/legacy/server/lgOrderLink')).linkLegacyOrdersByPo(u.name).then((r) => ({ linked: r.linked.length, unclear: r.twoOrders.length })),
  obndSeries: async () => (await import('@/modules/orders/server/directDispatch')).flagObndSeriesOrders(),
  purchaseOrders: async (u) => (await import('@/modules/maintenance/server/jobPurchaseOrderMap')).runPurchaseOrderMap({ apply: true, user: { id: u.id || 0, name: u.name }, files: {} }),
  dailyOps: async () => (await import('@/modules/maintenance/server/dailyOpsChallanLink')).linkDailyOpsByChallan(),
  jwAi: async (u) => (await import('@/modules/accounts/server/jwOrders')).runJwOrderAi(u),
  contractorBills: async () => (await import('@/modules/accounts/server/contractorBillMarks')).recheckContractorBills().then((n) => ({ checked: n })),
  voucherSize: async (u) => (await import('@/modules/fix/server/voucherSize')).runVoucherSizeAutoSave(u),
  purchaseRecon: async () => (await import('./tallyLinks')).refreshTallyLinks(),
  sales: async (u, o) => (await import('./salesOrderMap')).runSalesOrderAutoLink(u, o.ai ? {} : { ai: false }),
  receipts: async (u) => (await import('./receiptMap')).runReceiptAutoLink(u),
  deliveryNotes: async (u) => (await import('@/modules/dispatch/server/dnOrders')).runDnOrderAutoLink(u),
  jwLegacy: async (u) => (await import('@/modules/accounts/server/billMatch')).runJwLegacyMatch(u),
  jwOrders: async (u) => (await import('@/modules/accounts/server/jwOrders')).runJwOrderAutoLink(u),
  unbilled: async (u) => (await import('@/modules/dispatch/server/unbilled')).runUnbilledAutoLink(u),
  galvChallans: async (u) => (await import('@/modules/registers/server/galvTallyLink')).runGalvTallyChallanMatch(u),
  legacyCycle: async (u) => {
    const { CYCLE_TABLE_MIGRATION, runLegacyCycle } = await import('@/modules/legacy/server/legacyCycle');
    const r = await runLegacyCycle({ apply: true, user: { id: u.id || null, name: u.name }, tag: 'TALLY_MAPPING' });
    return { inserted: r.inserted, extended: r.extended, poSet: r.poSet, unchanged: r.unchanged, kept: r.kept, ...(r.cycleTable ? {} : { skipped: `migration ${CYCLE_TABLE_MIGRATION} not applied` }) };
  },
};

/** Links saved so far (orders on Tally rows, purchases on indents, legacy orders on app orders): a pass that raises it runs again. */
async function linkCount(): Promise<number> {
  const { prisma } = await import('@/lib/prisma');
  const r = await prisma.$queryRaw<{ n: bigint }[]>`SELECT (SELECT count(*) FROM tl_order_links)
    + coalesce((SELECT count(*) FILTER (WHERE order_id IS NOT NULL) FROM purchase_order_map), 0)
    + (SELECT count(*) FROM lg_order WHERE order_id IS NOT NULL) AS n`.catch(() => [{ n: BigInt(-1) }]);
  return Number(r[0]?.n ?? -1);
}

async function runOnce(o: TallyMappingOptions): Promise<TallyMappingRun> {
  const startedAt = new Date();
  const maxPasses = MAPPING_MAX_PASSES_DEFAULT; // no setting may gate the chain (rule 243)
  let steps: TallyMappingStepResult[] = [];
  let before = await linkCount();
  let pass = 1;
  // Puja 25-12-2026 "upay nikalo": the run line is opened RUNNING at the start and updated after every step, so a run
  // cut by an app restart (deploy) is seen – and resumeCutTallyMapping runs the chain again when the app is back.
  const rowId = o.log !== false ? await openRunRow(o, startedAt).catch(() => null) : null;
  for (; pass <= maxPasses; pass++) {
    steps = await runSteps(o, rowId, pass);
    const after = await linkCount();
    if (after < 0 || after <= before) break;
    before = after;
  }
  const line = `${mappingRunLine(o.trigger, steps)} · passes: ${Math.min(pass, maxPasses)}`;
  const run: TallyMappingRun = { queued: false, ok: steps.every((s) => s.ok), line, steps, ms: Date.now() - startedAt.getTime() };
  if (o.log !== false) await logMappingRun(o, startedAt, run, rowId).catch((e) => console.warn(`[tally mapping] run line not saved: ${(e as Error).message}`));
  return run;
}

async function runSteps(o: TallyMappingOptions, rowId: number | null = null, pass = 1): Promise<TallyMappingStepResult[]> {
  const u: AuthUser = { ...N8N_USER, username: 'tally-mapping', name: o.by ?? DEFAULT_BY };
  const steps: TallyMappingStepResult[] = [];
  for (const s of TALLY_MAPPING_STEPS) {
    const t = Date.now();
    try {
      const result = await RUNNERS[s.key](u, o);
      steps.push({ key: s.key, ok: true, ms: Date.now() - t, result });
    } catch (e) {
      console.error(`[tally mapping] ${s.key}`, e);
      steps.push({ key: s.key, ok: false, ms: Date.now() - t, error: (e as Error)?.message ?? String(e) });
    }
    if (rowId) await progressRunRow(rowId, `running – pass ${pass}, ${steps.length}/${TALLY_MAPPING_STEPS.length} steps: ${mappingRunLine(o.trigger, steps)}`);
  }
  return steps;
}

type State = { running: Promise<TallyMappingRun> | null; queued: TallyMappingOptions | null };
const g = globalThis as unknown as { __ceebuildTallyMapping?: State };
const state = (): State => (g.__ceebuildTallyMapping ??= { running: null, queued: null });

/** Run the whole chain now (or once more right after the run in progress). Never throws: failures are in the result. */
export function runTallyMapping(o: TallyMappingOptions): Promise<TallyMappingRun> {
  const st = state();
  if (st.running) {
    st.queued = mergeQueued(st.queued, { ...o, log: true });
    return Promise.resolve({ queued: true, ok: true, line: `Tally mapping run (${o.trigger}): queued – runs right after the run in progress`, steps: [], ms: 0 });
  }
  st.running = (async () => {
    let last = await runOnce(o);
    while (st.queued) {
      const q = st.queued;
      st.queued = null;
      last = await runOnce(q);
    }
    return last;
  })().finally(() => {
    st.running = null;
  });
  return st.running;
}

/** The job row (SCHEDULED, always on, daily catch-up) – made when missing, so no migration is needed. */
export async function ensureTallyMappingJob(): Promise<void> {
  const { prisma } = await import('@/lib/prisma');
  await prisma.$executeRaw`INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order)
    VALUES (${TALLY_MAPPING_JOB}, ${TALLY_MAPPING_LABEL}, 'SCHEDULED', ${TALLY_MAPPING_SCHEDULE}, TRUE, ${TALLY_MAPPING_DESCRIPTION}, 'App only', 171)
    ON CONFLICT (job_key) DO UPDATE SET enabled = TRUE, kind = 'SCHEDULED'`;
}

/** One "Tally mapping run" line on Admin › Scheduler (Last runs) + the job's last run. */
async function openRunRow(o: TallyMappingOptions, startedAt: Date): Promise<number> {
  const { prisma } = await import('@/lib/prisma');
  await ensureTallyMappingJob();
  const r = await prisma.scheduledJobRun.create({
    data: { jobKey: TALLY_MAPPING_JOB, slot: `tally-${startedAt.toISOString()}-${Math.random().toString(36).slice(2, 7)}`, triggerKind: 'TALLY_LOAD', status: 'RUNNING', startedAt, result: 'running – started', byName: o.trigger.slice(0, 200), host: hostname().slice(0, 100) },
  });
  return r.id;
}

async function progressRunRow(id: number, result: string) {
  const { prisma } = await import('@/lib/prisma');
  await prisma.scheduledJobRun.update({ where: { id }, data: { result: result.slice(0, 2000) } }).catch(() => undefined);
}

/**
 * App start (Puja 25-12-2026 "upay nikalo"): a mapping run left RUNNING in the last 24 h was cut by a restart (deploy).
 * It is closed "STOPPED – cut by app restart" and the whole chain runs again (linked records are never re-matched, so
 * a re-run only does what the cut run did not). Repeats after every restart until one run finishes.
 */
export async function resumeCutTallyMapping(): Promise<string> {
  const { prisma } = await import('@/lib/prisma');
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const cut = await prisma.scheduledJobRun.findMany({ where: { jobKey: TALLY_MAPPING_JOB, status: 'RUNNING', startedAt: { gte: since, lt: new Date(Date.now() - process.uptime() * 1000) } }, select: { id: true, result: true } });
  if (!cut.length) return 'no cut run';
  await prisma.scheduledJobRun.updateMany({
    where: { id: { in: cut.map((c) => c.id) } },
    data: { status: 'STOPPED', finishedAt: new Date(), error: 'cut by app restart (deploy) – mapping run again on start' },
  });
  void runTallyMapping({ trigger: 'again after app restart (a deploy cut the run)' });
  return `${cut.length} cut run(s) closed, mapping started again`;
}

async function logMappingRun(o: TallyMappingOptions, startedAt: Date, run: TallyMappingRun, rowId: number | null = null) {
  const { prisma } = await import('@/lib/prisma');
  await ensureTallyMappingJob();
  const status = run.ok ? 'OK' : 'ERROR';
  const failed = run.steps.filter((s) => !s.ok);
  const error = failed.length ? failed.map((s) => `${s.key}: ${s.error ?? ''}`).join('; ').slice(0, 2000) : null;
  const result = run.line.slice(0, 2000);
  if (rowId) {
    await prisma.scheduledJobRun.update({ where: { id: rowId }, data: { status, finishedAt: new Date(), durationMs: run.ms, result, error } });
    await prisma.scheduledJob.update({ where: { jobKey: TALLY_MAPPING_JOB }, data: { lastRunAt: new Date(), lastStatus: status, lastError: error, lastResult: result, lastDurationMs: run.ms } });
    return;
  }
  await prisma.scheduledJobRun.create({
    data: {
      jobKey: TALLY_MAPPING_JOB,
      slot: `tally-${startedAt.toISOString()}-${Math.random().toString(36).slice(2, 7)}`,
      triggerKind: 'TALLY_LOAD',
      status,
      startedAt,
      finishedAt: new Date(),
      durationMs: run.ms,
      result,
      error,
      byName: o.trigger.slice(0, 200),
      host: hostname().slice(0, 100),
    },
  });
  await prisma.scheduledJob.update({ where: { jobKey: TALLY_MAPPING_JOB }, data: { lastRunAt: new Date(), lastStatus: status, lastError: error, lastResult: result, lastDurationMs: run.ms } });
}
