import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { logEdit } from '@/modules/registers/server/parse';
import { cronValid, nextRun, schedulerAllowed, slotKey } from '@/lib/scheduler/cron';
import { JOB_RUNNERS } from './jobs';
import { runJob, schedulerRunning } from './runner';

/** /admin/scheduler (Admin): jobs, enable / disable, schedule, run now, last runs. */
export async function schedulerView() {
  const [jobs, runs] = await Promise.all([
    prisma.scheduledJob.findMany({ orderBy: [{ sortOrder: 'asc' }, { jobKey: 'asc' }] }),
    prisma.scheduledJobRun.findMany({ orderBy: { id: 'desc' }, take: 100 }),
  ]);
  const now = new Date();
  return {
    envEnabled: schedulerAllowed(process.env),
    running: schedulerRunning(),
    jobs: jobs.map((j) => ({
      jobKey: j.jobKey,
      label: j.label,
      kind: j.kind,
      schedule: j.schedule,
      enabled: j.enabled,
      description: j.description,
      delivery: j.delivery,
      hasRunner: !!JOB_RUNNERS[j.jobKey],
      nextRun: j.kind === 'SCHEDULED' && j.enabled && j.schedule ? (nextRun(j.schedule, now)?.toISOString() ?? null) : null,
      lastRunAt: j.lastRunAt?.toISOString() ?? null,
      lastStatus: j.lastStatus,
      lastError: j.lastError,
      lastResult: j.lastResult,
      lastDurationMs: j.lastDurationMs,
      updatedByName: j.updatedByName,
    })),
    runs: runs.map((r) => ({ id: r.id, jobKey: r.jobKey, slot: r.slot, trigger: r.triggerKind, status: r.status, startedAt: r.startedAt.toISOString(), durationMs: r.durationMs, error: r.error, result: r.result, byName: r.byName, host: r.host })),
  };
}

async function job(jobKey: string) {
  const j = await prisma.scheduledJob.findUnique({ where: { jobKey } });
  if (!j) throw new UserError('Job not found.');
  return j;
}

export async function setJobEnabled(jobKey: string, enabled: boolean, user: AuthUser) {
  const j = await job(jobKey);
  if (j.kind !== 'SCHEDULED') throw new UserError('External jobs run on n8n; switch them there.');
  await prisma.$transaction(async (tx) => {
    await tx.scheduledJob.update({ where: { jobKey }, data: { enabled, updatedByName: user.name, updatedAt: new Date() } });
    await logEdit(tx, user, 'scheduled_jobs', 0, `${jobKey}.enabled`, String(j.enabled), String(enabled));
  });
  return { jobKey, enabled };
}

export async function setJobSchedule(jobKey: string, schedule: string, user: AuthUser) {
  const j = await job(jobKey);
  if (j.kind !== 'SCHEDULED') throw new UserError('External jobs run on n8n.');
  const s = schedule.trim().replace(/\s+/g, ' ');
  if (!cronValid(s)) throw new UserError('Schedule must be 5 cron fields in IST: minute hour day month weekday, e.g. "0 9 * * *" (09:00 daily) or "*/10 * * * *".');
  await prisma.$transaction(async (tx) => {
    await tx.scheduledJob.update({ where: { jobKey }, data: { schedule: s, updatedByName: user.name, updatedAt: new Date() } });
    await logEdit(tx, user, 'scheduled_jobs', 0, `${jobKey}.schedule`, j.schedule, s);
  });
  return { jobKey, schedule: s };
}

/** Run now (works even with SCHEDULER_ENABLED off – it is a manual trigger). */
export async function runJobNow(jobKey: string, user: AuthUser) {
  const j = await job(jobKey);
  if (j.kind !== 'SCHEDULED' || !JOB_RUNNERS[jobKey]) throw new UserError('This job runs on n8n, not in the app.');
  const out = await runJob(jobKey, { slot: `manual-${slotKey(new Date())}-${Date.now() % 100000}`, trigger: 'MANUAL', byName: user.name });
  await logEdit(prisma, user, 'scheduled_jobs', 0, `${jobKey}.run_now`, null, out.status).catch(() => undefined);
  return out;
}
