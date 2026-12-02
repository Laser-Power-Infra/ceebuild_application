/**
 * Users usage report + auto logout (spec 7D, Puja 01-12-2026). Pure functions (no server imports):
 * used by the beacon route, the report, the n8n summary, the client activity tracker and tests.
 */

// ---------- device from the user agent
export function parseDevice(ua: string | null | undefined): string {
  const s = String(ua ?? '');
  if (!s) return 'Unknown';
  const kind = /iPad|Tablet/i.test(s) ? 'Tablet' : /Mobi|Android|iPhone/i.test(s) ? 'Mobile' : 'Desktop';
  const os = /Windows/i.test(s) ? 'Windows' : /Android/i.test(s) ? 'Android' : /iPhone|iPad|iOS/i.test(s) ? 'iOS' : /Mac OS X|Macintosh/i.test(s) ? 'macOS' : /Linux/i.test(s) ? 'Linux' : 'Other OS';
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : 'Other browser';
  return `${kind} · ${os} · ${browser}`;
}

// ---------- auto logout state (client tracker): non-admin users only
export type IdleState = 'active' | 'warn' | 'logout';
export interface IdleSettings {
  warnMin: number;
  logoutMin: number;
}
export function idleState(lastActivityMs: number, nowMs: number, s: IdleSettings, exempt: boolean): IdleState {
  if (exempt || !(s.logoutMin > 0)) return 'active';
  const idleMin = (nowMs - lastActivityMs) / 60_000;
  if (idleMin >= s.logoutMin) return 'logout';
  if (idleMin >= Math.min(s.warnMin, s.logoutMin)) return 'warn';
  return 'active';
}
/** Seconds left before the auto logout (for the warning countdown). */
export const secondsToLogout = (lastActivityMs: number, nowMs: number, logoutMin: number) =>
  Math.max(0, Math.round((lastActivityMs + logoutMin * 60_000 - nowMs) / 1000));

/** Split an interval since the last beacon into active / idle seconds: idle after `idleAfterSec` without input. */
export function splitActiveIdle(sinceMs: number, nowMs: number, lastInputMs: number, idleAfterSec: number): { activeSec: number; idleSec: number } {
  const total = Math.max(0, Math.round((nowMs - sinceMs) / 1000));
  const idleFrom = Math.max(sinceMs, lastInputMs + idleAfterSec * 1000);
  const idleSec = Math.min(total, Math.max(0, Math.round((nowMs - idleFrom) / 1000)));
  return { activeSec: total - idleSec, idleSec };
}

// ---------- working days
/** "1,2,3,4,5,6" -> ISO weekdays (1 = Monday ... 7 = Sunday). */
export function parseWorkingDays(v: string | null | undefined): number[] {
  const out = String(v ?? '')
    .split(/[,\s]+/)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
  return out.length ? [...new Set(out)].sort() : [1, 2, 3, 4, 5, 6];
}
export const isoWeekday = (d: Date) => ((d.getUTCDay() + 6) % 7) + 1;
/** Working days (yyyy-mm-dd) from `from` to `to` inclusive. */
export function workingDaysBetween(from: string, to: string, workingDays: number[]): string[] {
  const out: string[] = [];
  const end = new Date(`${to}T00:00:00Z`).getTime();
  for (let t = new Date(`${from}T00:00:00Z`).getTime(); t <= end; t += 86_400_000) {
    const d = new Date(t);
    if (workingDays.includes(isoWeekday(d))) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

// ---------- report
export interface UsageUser {
  id: number;
  name: string;
  role: string;
  isActive: boolean;
  isAdminExempt: boolean;
  lastLoginAt: string | null;
}
export interface ActivityAgg {
  userId: number;
  logins: number;
  activeSec: number;
  idleSec: number;
  pageViews: number;
  autoLogouts: number;
  lastSeen: string | null;
  lastDevice: string | null;
  /** yyyy-mm-dd days with any activity (login, page, heartbeat). */
  activeDays: string[];
  topPages: { path: string; views: number }[];
}
export interface ActionAgg {
  userId: number;
  total: number;
  /** count by table (edit_logs.table_name) */
  byTable: Record<string, number>;
}
export interface TaskAgg {
  userId: number;
  assigned: number;
  closed: number;
  overdue: number;
  /** average hours from created to closed (closed tasks only) */
  avgCloseHours: number | null;
}
export type UsageFlag = { code: 'NO_LOGIN' | 'OVERDUE_TASKS' | 'NEVER_LOGGED_IN'; text: string };
export interface UsageRow extends UsageUser {
  logins: number;
  activeSec: number;
  idleSec: number;
  activePct: number | null;
  pageViews: number;
  autoLogouts: number;
  actions: number;
  actionsByKind: { kind: string; count: number }[];
  topPages: { path: string; views: number }[];
  tasksAssigned: number;
  tasksClosed: number;
  tasksOverdue: number;
  avgCloseHours: number | null;
  lastSeen: string | null;
  device: string | null;
  missedWorkingDays: string[];
  flags: UsageFlag[];
}

/** Action kind from an edit_logs table name (entries / approvals / uploads / prints / mails). */
export function actionKind(table: string): string {
  const t = table.toLowerCase();
  if (/approv|decision|override/.test(t)) return 'Approvals';
  if (/upload|file|attachment|doc/.test(t)) return 'Uploads';
  if (/print|pdf/.test(t)) return 'Prints';
  if (/mail|whatsapp|notice|message|send/.test(t)) return 'Mails / WhatsApp';
  return 'Entries / edits';
}

export function buildUsageRows(
  users: UsageUser[],
  activity: ActivityAgg[],
  actions: ActionAgg[],
  tasks: TaskAgg[],
  workingDays: string[],
): UsageRow[] {
  const A = new Map(activity.map((a) => [a.userId, a]));
  const E = new Map(actions.map((a) => [a.userId, a]));
  const T = new Map(tasks.map((a) => [a.userId, a]));
  return users
    .filter((u) => u.isActive)
    .map((u) => {
      const a = A.get(u.id);
      const e = E.get(u.id);
      const t = T.get(u.id);
      const kinds = new Map<string, number>();
      for (const [table, n] of Object.entries(e?.byTable ?? {})) kinds.set(actionKind(table), (kinds.get(actionKind(table)) ?? 0) + n);
      const days = new Set(a?.activeDays ?? []);
      const missed = workingDays.filter((d) => !days.has(d));
      const flags: UsageFlag[] = [];
      if (!u.lastLoginAt && !a?.lastSeen) flags.push({ code: 'NEVER_LOGGED_IN', text: 'Never logged in' });
      else if (missed.length) flags.push({ code: 'NO_LOGIN', text: `No login on ${missed.length} working day${missed.length > 1 ? 's' : ''}` });
      if ((t?.overdue ?? 0) > 0) flags.push({ code: 'OVERDUE_TASKS', text: `${t!.overdue} overdue task${t!.overdue > 1 ? 's' : ''}` });
      const active = a?.activeSec ?? 0;
      const idle = a?.idleSec ?? 0;
      return {
        ...u,
        logins: a?.logins ?? 0,
        activeSec: active,
        idleSec: idle,
        activePct: active + idle > 0 ? Math.round((active / (active + idle)) * 100) : null,
        pageViews: a?.pageViews ?? 0,
        autoLogouts: a?.autoLogouts ?? 0,
        actions: e?.total ?? 0,
        actionsByKind: [...kinds].map(([kind, count]) => ({ kind, count })).sort((x, y) => y.count - x.count),
        topPages: a?.topPages ?? [],
        tasksAssigned: t?.assigned ?? 0,
        tasksClosed: t?.closed ?? 0,
        tasksOverdue: t?.overdue ?? 0,
        avgCloseHours: t?.avgCloseHours ?? null,
        lastSeen: a?.lastSeen ?? u.lastLoginAt,
        device: a?.lastDevice ?? null,
        missedWorkingDays: missed,
        flags,
      };
    })
    .sort((x, y) => y.flags.length - x.flags.length || x.name.localeCompare(y.name));
}

export function fmtDuration(sec: number): string {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** Plain-text summary for Puja (n8n sends it; the app never mails it itself). */
export function usageSummaryText(period: string, from: string, to: string, rows: UsageRow[]): string {
  const flagged = rows.filter((r) => r.flags.length);
  const lines = [
    `Ceebuild app usage – ${period} ${from === to ? from : `${from} to ${to}`}`,
    `${rows.filter((r) => r.logins > 0 || r.pageViews > 0).length} of ${rows.length} users active.`,
    '',
    ...rows.map(
      (r) =>
        `${r.name} (${r.role}): ${r.logins} login(s), active ${fmtDuration(r.activeSec)} / idle ${fmtDuration(r.idleSec)}, ${r.actions} action(s), tasks ${r.tasksClosed}/${r.tasksAssigned} closed` +
        (r.flags.length ? ` – FLAG: ${r.flags.map((f) => f.text).join('; ')}` : ''),
    ),
  ];
  if (flagged.length) lines.push('', `Flags: ${flagged.length} user(s).`);
  lines.push('', 'Missed hourly entries: pending (hourly entry screen not built yet).');
  return lines.join('\n');
}

/** Page-view path cleaned for storage (no query string, ids folded). */
export function cleanPath(p: unknown): string | null {
  const s = String(p ?? '').split('?')[0].split('#')[0].slice(0, 200);
  if (!s.startsWith('/') || s.startsWith('//')) return null;
  return s;
}

// ---------- unsaved-form drafts (kept in localStorage before an auto logout)
export const DRAFT_PREFIX = 'ceebuild:draft:';
export const draftKey = (path: string) => `${DRAFT_PREFIX}${path}`;
export type DraftField = { k: string; v: string; c?: boolean };
/** Only meaningful values: never passwords / files / hidden inputs (filtered by the caller too). */
export function keepDraftField(type: string, name: string): boolean {
  const t = type.toLowerCase();
  if (['password', 'file', 'hidden', 'submit', 'button', 'reset', 'image'].includes(t)) return false;
  return !/pass|secret|otp|token|api.?key/i.test(name);
}
