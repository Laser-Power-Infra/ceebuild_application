import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { logEdit } from '@/modules/registers/server/parse';
import { cronValid, nextRun, schedulerAllowed, slotKey } from '@/lib/scheduler/cron';
import { isDeliverable, recipientList } from '@/lib/scheduler/delivery';
import { TALLY_MAPPING_JOB } from '@/lib/finance/tallyMapping';
import { JOB_DESCRIPTIONS, JOB_RUNNERS } from './jobs';
import { runJob, schedulerRunning } from './runner';

/** Jobs that cannot be switched off on this page (rule 243: Tally mapping, no on/off switch). */
const ALWAYS_ON_JOBS: string[] = [TALLY_MAPPING_JOB];

/** /admin/scheduler (Admin): jobs, enable / disable, schedule, run now, last runs. */
export async function schedulerView() {
  // Rule 243: the Tally mapping catch-up job is made by the app when missing (no migration).
  await (await import('@/modules/finance/server/tallyMapping')).ensureTallyMappingJob().catch(() => undefined);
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
      description: JOB_DESCRIPTIONS[j.jobKey] ?? j.description,
      delivery: j.delivery,
      hasRunner: !!JOB_RUNNERS[j.jobKey],
      alwaysOn: ALWAYS_ON_JOBS.includes(j.jobKey),
      deliverable: isDeliverable(j.jobKey),
      autoSend: j.autoSend,
      mailTo: j.mailTo,
      whatsappTo: j.whatsappTo,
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
  if (!enabled && ALWAYS_ON_JOBS.includes(jobKey)) throw new UserError('The Tally mapping run is always on (rule 243, Puja 11-12-2026: Tally data is mapped as soon as it arrives). Change its time instead.');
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

/** Delivery from the app: auto-send switch (default OFF) and recipients of a job's result. */
export async function setJobDelivery(jobKey: string, input: { autoSend?: unknown; mailTo?: unknown; whatsappTo?: unknown }, user: AuthUser) {
  const j = await job(jobKey);
  if (!isDeliverable(jobKey)) throw new UserError('This job sends nothing itself (its module has its own send switch).');
  const data: { autoSend?: boolean; mailTo?: string | null; whatsappTo?: string | null } = {};
  if (input.autoSend !== undefined) data.autoSend = input.autoSend === true;
  if (input.mailTo !== undefined) {
    const list = recipientList(String(input.mailTo ?? ''));
    const bad = list.filter((x) => x.toUpperCase() !== 'ADMINS' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    if (bad.length) throw new UserError(`Not a mail address: ${bad.join(', ')} (use "ADMINS" for all Admin users).`);
    data.mailTo = list.join(', ') || null;
  }
  if (input.whatsappTo !== undefined) {
    const list = recipientList(String(input.whatsappTo ?? ''));
    const bad = list.filter((x) => !/^\+?\d{10,13}$/.test(x));
    if (bad.length) throw new UserError(`Not a mobile number: ${bad.join(', ')}.`);
    data.whatsappTo = list.join(', ') || null;
  }
  await prisma.$transaction(async (tx) => {
    await tx.scheduledJob.update({ where: { jobKey }, data: { ...data, updatedByName: user.name, updatedAt: new Date() } });
    for (const [k, v] of Object.entries(data)) await logEdit(tx, user, 'scheduled_jobs', 0, `${jobKey}.${k}`, String((j as Record<string, unknown>)[k] ?? ''), String(v ?? ''));
  });
  return { jobKey, ...data };
}

/** Run now (works even with SCHEDULER_ENABLED off – it is a manual trigger). */
export async function runJobNow(jobKey: string, user: AuthUser) {
  const j = await job(jobKey);
  if (j.kind !== 'SCHEDULED' || !JOB_RUNNERS[jobKey]) throw new UserError('This job runs on n8n, not in the app.');
  const out = await runJob(jobKey, { slot: `manual-${slotKey(new Date())}-${Date.now() % 100000}`, trigger: 'MANUAL', byName: user.name });
  await logEdit(prisma, user, 'scheduled_jobs', 0, `${jobKey}.run_now`, null, out.status).catch(() => undefined);
  return out;
}
