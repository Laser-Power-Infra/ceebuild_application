import 'server-only';
import { hostname } from 'os';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { cronMatches, minutesBetween, parseCron, schedulerAllowed, slotKey, summariseResult } from '@/lib/scheduler/cron';
import { JOB_RUNNERS } from './jobs';
import { deliverJobResult } from './deliver';

/**
 * In-app scheduler (replaces n8n's schedules for app-side jobs, 02-12-2026 r2). Started from
 * src/instrumentation.ts on the nodejs runtime when SCHEDULER_ENABLED=1 (never in dev / tests).
 * Every minute each enabled SCHEDULED job whose cron (IST) matches is run once: the run row
 * (job_key + slot unique) is the lock, so a second container / instance never runs the same slot.
 */

const TICK_MS = 30_000;
const running = new Set<string>();

export type RunOutcome = { ran: boolean; status: 'OK' | 'ERROR' | 'SKIPPED'; reason?: string; result?: string; error?: string; durationMs?: number };

/** Claim job + slot (unique insert) and run it. Returns SKIPPED when another run holds the slot. */
export async function runJob(jobKey: string, opts: { slot: string; trigger: 'SCHEDULE' | 'MANUAL'; byName?: string }): Promise<RunOutcome> {
  const fn = JOB_RUNNERS[jobKey];
  if (!fn) return { ran: false, status: 'SKIPPED', reason: 'No such app job (external jobs stay on n8n).' };
  let runId: number;
  try {
    const r = await prisma.scheduledJobRun.create({ data: { jobKey, slot: opts.slot, triggerKind: opts.trigger, byName: opts.byName ?? 'Scheduler', host: hostname().slice(0, 100) } });
    runId = r.id;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { ran: false, status: 'SKIPPED', reason: 'Already run for this slot.' };
    throw e;
  }
  running.add(jobKey);
  const t0 = Date.now();
  let status: 'OK' | 'ERROR' = 'OK';
  let result: string | null = null;
  let error: string | null = null;
  try {
    const raw = await fn();
    // Delivery from the app (mail / WhatsApp) behind the job's own auto-send – see deliver.ts.
    const delivery = await deliverJobResult(jobKey, raw).catch((e: Error) => ({ status: `delivery error: ${e.message}` }));
    result = summariseResult(delivery ? { delivery, result: raw } : raw);
  } catch (e) {
    status = 'ERROR';
    error = ((e as Error).message ?? String(e)).slice(0, 2000);
    console.error(`[scheduler] ${jobKey} failed`, e);
  } finally {
    running.delete(jobKey);
  }
  const durationMs = Date.now() - t0;
  const now = new Date();
  await prisma.scheduledJobRun.update({ where: { id: runId }, data: { status, finishedAt: now, durationMs, result, error } }).catch(() => undefined);
  await prisma.scheduledJob
    .update({ where: { jobKey }, data: { lastRunAt: now, lastStatus: status, lastError: error, lastResult: result, lastDurationMs: durationMs } })
    .catch(() => undefined);
  return { ran: true, status, result: result ?? undefined, error: error ?? undefined, durationMs };
}

/** One scheduler pass over the minutes since the last pass (catch-up up to 10 minutes). */
export async function tick(from: Date, to: Date) {
  const jobs = await prisma.scheduledJob.findMany({ where: { kind: 'SCHEDULED', enabled: true } });
  for (const minute of minutesBetween(from, to)) {
    for (const j of jobs) {
      if (!j.schedule || !JOB_RUNNERS[j.jobKey] || running.has(j.jobKey)) continue;
      const spec = parseCron(j.schedule);
      if (!spec || !cronMatches(spec, minute)) continue;
      // Not awaited one by one: a slow job (Power BI) must not hold up the others.
      void runJob(j.jobKey, { slot: slotKey(minute), trigger: 'SCHEDULE' }).catch((e) => console.error(`[scheduler] ${j.jobKey}`, e));
    }
  }
}

const g = globalThis as unknown as { __ceebuildScheduler?: NodeJS.Timeout };

export function startScheduler() {
  if (!schedulerAllowed(process.env)) return false;
  if (g.__ceebuildScheduler) return true;
  let last = new Date(Date.now() - 60_000);
  const loop = async () => {
    const now = new Date();
    try {
      await tick(last, now);
    } catch (e) {
      console.error('[scheduler] tick failed', e);
    }
    last = now;
  };
  g.__ceebuildScheduler = setInterval(() => void loop(), TICK_MS);
  g.__ceebuildScheduler.unref?.();
  // Rule 243: the Tally mapping catch-up job row is made by the app when missing (no migration needed).
  void import('@/modules/finance/server/tallyMapping')
    .then((m) => m.ensureTallyMappingJob())
    .catch((e) => console.warn(`[scheduler] tally-mapping job row: ${(e as Error).message}`));
  console.log('[scheduler] started (SCHEDULER_ENABLED=1)');
  return true;
}

export const schedulerRunning = () => !!g.__ceebuildScheduler;
