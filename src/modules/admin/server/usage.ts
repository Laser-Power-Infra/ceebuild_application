import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { buildUsageRows, cleanPath, parseWorkingDays, usageSummaryText, workingDaysBetween, type ActivityAgg, type ActionAgg, type TaskAgg } from '@/lib/admin/usage';
import { getSettings, numSetting } from './settings';

const sql = Prisma.sql;
const KINDS = new Set(['PAGE', 'HEARTBEAT', 'IDLE_LOGOUT', 'LOGOUT']);
const clampSec = (v: unknown) => Math.max(0, Math.min(3600, Math.round(Number(v) || 0)));

/** One beacon from the client tracker (page view / heartbeat / auto logout). */
export async function recordBeacon(userId: number, body: Record<string, unknown>, device: string | null, ip: string | null) {
  const kind = String(body.kind ?? '');
  if (!KINDS.has(kind)) return;
  await prisma.userActivity.create({
    data: { userId, kind, path: cleanPath(body.path), activeSec: clampSec(body.activeSec), idleSec: clampSec(body.idleSec), device, ip },
  });
}

/** Settings the client tracker needs (auto logout only for non-exempt users). */
export async function trackerConfig(userId: number) {
  const [s, u] = await Promise.all([getSettings(), prisma.user.findUnique({ where: { id: userId }, select: { isAdminExempt: true } })]);
  return {
    exempt: u?.isAdminExempt ?? false,
    logoutMin: numSetting(s, 'IDLE_LOGOUT_MIN') ?? 30,
    warnMin: numSetting(s, 'IDLE_WARN_MIN') ?? 25,
    idleAfterSec: (numSetting(s, 'USAGE_IDLE_AFTER_MIN') ?? 2) * 60,
    heartbeatSec: Math.max(30, numSetting(s, 'USAGE_HEARTBEAT_SEC') ?? 60),
  };
}

const dayStart = (d: string) => new Date(`${d}T00:00:00+05:30`);
const dayEnd = (d: string) => new Date(new Date(`${d}T00:00:00+05:30`).getTime() + 86_400_000);

export async function usageReport(from: string, to: string) {
  const s = await getSettings();
  const a = dayStart(from);
  const b = dayEnd(to);
  const [users, act, pages, actions, tasks] = await Promise.all([
    prisma.user.findMany({ select: { id: true, name: true, role: true, isActive: true, isAdminExempt: true, lastLoginAt: true }, orderBy: { name: 'asc' } }),
    prisma.$queryRaw<{ user_id: number; logins: number; active: number; idle: number; views: number; autos: number; last_seen: Date | null; days: string[]; device: string | null }[]>(sql`
      SELECT user_id,
             count(*) FILTER (WHERE kind = 'LOGIN')::int AS logins,
             coalesce(sum(active_sec), 0)::int AS active,
             coalesce(sum(idle_sec), 0)::int AS idle,
             count(*) FILTER (WHERE kind = 'PAGE')::int AS views,
             count(*) FILTER (WHERE kind = 'IDLE_LOGOUT')::int AS autos,
             max(created_at) AS last_seen,
             array_agg(DISTINCT to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')) AS days,
             (array_agg(device ORDER BY created_at DESC) FILTER (WHERE device IS NOT NULL))[1] AS device
      FROM user_activity WHERE created_at >= ${a} AND created_at < ${b} GROUP BY user_id`),
    prisma.$queryRaw<{ user_id: number; path: string; n: number }[]>(sql`
      SELECT user_id, path, n FROM (
        SELECT user_id, path, count(*)::int AS n, row_number() OVER (PARTITION BY user_id ORDER BY count(*) DESC) AS rk
        FROM user_activity WHERE kind = 'PAGE' AND path IS NOT NULL AND created_at >= ${a} AND created_at < ${b} GROUP BY user_id, path
      ) x WHERE rk <= 5`),
    prisma.$queryRaw<{ user_id: number; table_name: string; n: number }[]>(sql`
      SELECT user_id, table_name, count(*)::int AS n FROM "edit-logs"
      WHERE user_id IS NOT NULL AND created_at >= ${a} AND created_at < ${b} GROUP BY user_id, table_name`),
    prisma.$queryRaw<{ user_id: number; assigned: number; closed: number; overdue: number; avg_h: number | null }[]>(sql`
      SELECT assigned_to_user_id AS user_id,
             count(*) FILTER (WHERE created_at < ${b})::int AS assigned,
             count(*) FILTER (WHERE status = 'CLOSED' AND closed_at >= ${a} AND closed_at < ${b})::int AS closed,
             count(*) FILTER (WHERE status = 'OPEN' AND due_date < CURRENT_DATE)::int AS overdue,
             avg(extract(epoch FROM closed_at - created_at) / 3600) FILTER (WHERE status = 'CLOSED' AND closed_at >= ${a} AND closed_at < ${b})::float AS avg_h
      FROM admin_tasks WHERE assigned_to_user_id IS NOT NULL AND (status = 'OPEN' OR closed_at >= ${a}) GROUP BY assigned_to_user_id`),
  ]);

  const top = new Map<number, { path: string; views: number }[]>();
  for (const p of pages) top.set(p.user_id, [...(top.get(p.user_id) ?? []), { path: p.path, views: p.n }]);
  const activity: ActivityAgg[] = act.map((r) => ({
    userId: r.user_id,
    logins: r.logins,
    activeSec: r.active,
    idleSec: r.idle,
    pageViews: r.views,
    autoLogouts: r.autos,
    lastSeen: r.last_seen?.toISOString() ?? null,
    lastDevice: r.device,
    activeDays: r.days ?? [],
    topPages: top.get(r.user_id) ?? [],
  }));
  const byUser = new Map<number, ActionAgg>();
  for (const r of actions) {
    const x = byUser.get(r.user_id) ?? { userId: r.user_id, total: 0, byTable: {} };
    x.total += r.n;
    x.byTable[r.table_name] = r.n;
    byUser.set(r.user_id, x);
  }
  const taskAgg: TaskAgg[] = tasks.map((t) => ({ userId: t.user_id, assigned: t.assigned, closed: t.closed, overdue: t.overdue, avgCloseHours: t.avg_h === null ? null : Math.round(t.avg_h * 10) / 10 }));

  // Working days up to today only (a future day cannot be "missed").
  const todayIst = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const wd = workingDaysBetween(from, to < todayIst ? to : todayIst, parseWorkingDays(s.WORKING_DAYS));
  const rows = buildUsageRows(
    users.map((u) => ({ id: u.id, name: u.name, role: u.role, isActive: u.isActive, isAdminExempt: u.isAdminExempt, lastLoginAt: u.lastLoginAt?.toISOString() ?? null })),
    activity,
    [...byUser.values()],
    taskAgg,
    wd,
  );
  // ADM-01 (UI templates rev 1): AI questions and cost per user (Ask Ceebuild); a missing table just shows "–".
  const [aiQ, aiCost] = await Promise.all([
    prisma.$queryRaw<{ user_id: number; q: number; ai_q: number }[]>(sql`
      SELECT c.user_id, count(*)::int AS q, count(*) FILTER (WHERE m.mode = 'AI')::int AS ai_q
      FROM assistant_messages m JOIN assistant_conversations c ON c.id = m.conversation_id
      WHERE m.sender = 'USER' AND c.user_id IS NOT NULL AND m.created_at >= ${a} AND m.created_at < ${b} GROUP BY c.user_id`).catch(() => []),
    prisma.$queryRaw<{ user_id: number; usd: number }[]>(sql`
      SELECT user_id, coalesce(sum(cost_usd), 0)::float AS usd FROM assistant_spend_ledger
      WHERE user_id IS NOT NULL AND created_at >= ${a} AND created_at < ${b} GROUP BY user_id`).catch(() => []),
  ]);
  const qBy = new Map(aiQ.map((x) => [x.user_id, x]));
  const cBy = new Map(aiCost.map((x) => [x.user_id, x.usd]));
  return {
    from,
    to,
    workingDays: wd,
    rows: rows.map((r) => ({ ...r, aiQuestions: qBy.get(r.id)?.q ?? 0, aiModeQuestions: qBy.get(r.id)?.ai_q ?? 0, aiCostUsd: cBy.get(r.id) ?? 0 })),
  };
}

/** Daily / weekly summary for n8n (n8n mails / WhatsApps it to Puja; the app sends nothing). */
export async function usageSummary(period: 'daily' | 'weekly', date?: string) {
  const end = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date(Date.now() + 5.5 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
  const start = period === 'weekly' ? new Date(new Date(`${end}T00:00:00Z`).getTime() - 6 * 86_400_000).toISOString().slice(0, 10) : end;
  const r = await usageReport(start, end);
  const rows = r.rows.map((x) => ({ name: x.name, role: x.role, logins: x.logins, activeMin: Math.round(x.activeSec / 60), idleMin: Math.round(x.idleSec / 60), actions: x.actions, pageViews: x.pageViews, tasksAssigned: x.tasksAssigned, tasksClosed: x.tasksClosed, tasksOverdue: x.tasksOverdue, lastSeen: x.lastSeen, flags: x.flags.map((f) => f.text) }));
  return { period, from: start, to: end, subject: `Ceebuild app usage – ${period} ${start === end ? end : `${start} to ${end}`}`, text: usageSummaryText(period, start, end, r.rows), rows, flagged: rows.filter((x) => x.flags.length).length };
}
