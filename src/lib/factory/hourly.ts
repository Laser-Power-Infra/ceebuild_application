// Hourly machine entry (spec 7B): Kalyan records every machine every hour – running, or idle with a reason.
// n8n calls /api/n8n/hourly-check each hour; the app builds the WhatsApp text ("No ongoing production" +
// reasons) and escalates machines idle / not entered for N slots in a row. Shift hours, skipped hours (lunch),
// off weekdays, grace minutes and the escalation count come from factory_settings, never constants.
// Pure module (no DB): used by the server, the n8n route and tests.

export interface ShiftConfig {
  shiftStartHour: number;
  shiftEndHour: number;
  skipHours: number[];
  offWeekdays: number[];
  graceMinutes: number;
}

/** Hour slots of a working day: slot h = h:00 to h+1:00, start ≤ h < end, minus skipped hours. */
export function shiftSlots(cfg: ShiftConfig): number[] {
  const out: number[] = [];
  for (let h = Math.max(0, cfg.shiftStartHour); h < Math.min(24, cfg.shiftEndHour); h++) if (!cfg.skipHours.includes(h)) out.push(h);
  return out;
}

export interface IstClock {
  date: string;
  hour: number;
  minute: number;
  weekday: number;
}

/** Wall clock in IST (UTC+05:30) for a Date. */
export function istClock(now: Date): IstClock {
  const t = new Date(now.getTime() + 330 * 60_000);
  return { date: t.toISOString().slice(0, 10), hour: t.getUTCHours(), minute: t.getUTCMinutes(), weekday: t.getUTCDay() };
}

export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const isWorkingDay = (date: string, cfg: ShiftConfig) => !cfg.offWeekdays.includes(weekdayOf(date));

/** Slots of `date` whose entry is due by `now` (slot end + grace passed). Past dates: every slot; future: none. */
export function dueSlots(date: string, cfg: ShiftConfig, now: IstClock): number[] {
  if (!isWorkingDay(date, cfg)) return [];
  const all = shiftSlots(cfg);
  if (date < now.date) return all;
  if (date > now.date) return [];
  const mins = now.hour * 60 + now.minute;
  return all.filter((h) => (h + 1) * 60 + cfg.graceMinutes <= mins);
}

/** Slot the hourly check looks at now: the latest due slot of today, or null outside the shift. */
export function slotToCheck(cfg: ShiftConfig, now: IstClock): number | null {
  const due = dueSlots(now.date, cfg, now);
  return due.length ? due[due.length - 1] : null;
}

export interface HourlyEntryFact {
  machineId: number;
  date: string;
  hourSlot: number;
  status: string;
  idleReason?: string | null;
  reasonText?: string | null;
  pieces?: number | null;
}

export interface MissedSlot {
  date: string;
  hourSlot: number;
  machineIds: number[];
}

/**
 * Missed hourly entries (Users usage report flag): every due slot of every date in [from, to] where an
 * active machine has no entry. Returns one row per slot with the machines missing.
 */
export function missedSlots(machineIds: number[], entries: HourlyEntryFact[], dates: string[], cfg: ShiftConfig, now: IstClock): MissedSlot[] {
  const have = new Set(entries.map((e) => `${e.machineId}|${e.date}|${e.hourSlot}`));
  const out: MissedSlot[] = [];
  for (const d of dates) {
    for (const h of dueSlots(d, cfg, now)) {
      const miss = machineIds.filter((m) => !have.has(`${m}|${d}|${h}`));
      if (miss.length) out.push({ date: d, hourSlot: h, machineIds: miss });
    }
  }
  return out;
}

/** yyyy-mm-dd dates from `from` to `to` inclusive (max 92 days). */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  let t = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  while (t <= end && out.length < 92) {
    out.push(new Date(t).toISOString().slice(0, 10));
    t += 86_400_000;
  }
  return out;
}

export const slotLabel = (h: number) => `${String(h).padStart(2, '0')}:00–${String(h + 1).padStart(2, '0')}:00`;

export interface CheckMachine {
  id: number;
  code: string;
  name: string;
  /** Open breakdown reason, when the machine is under breakdown. */
  breakdown?: string | null;
}

export interface HourlyCheck {
  date: string;
  hourSlot: number;
  running: string[];
  idle: { code: string; reason: string }[];
  missing: string[];
  noProduction: boolean;
  message: string;
  escalate: { code: string; slots: number; reason: string }[];
  escalationMessage: string | null;
}

/**
 * The hourly check for one slot. `entries` = today's entries (all slots, for the consecutive count).
 * A machine with an open breakdown and no entry counts as idle (breakdown), not as "not entered".
 */
export function buildHourlyCheck(input: {
  date: string;
  hourSlot: number;
  machines: CheckMachine[];
  entries: HourlyEntryFact[];
  slots: number[];
  escalateAfter: number;
  reasonLabels: Record<string, string>;
}): HourlyCheck {
  const { date, hourSlot, machines, entries, slots, escalateAfter, reasonLabels } = input;
  const by = new Map(entries.filter((e) => e.date === date).map((e) => [`${e.machineId}|${e.hourSlot}`, e]));
  const reasonOf = (e: HourlyEntryFact) => [reasonLabels[e.idleReason ?? ''] ?? e.idleReason ?? '', e.reasonText ?? ''].filter(Boolean).join(' – ') || 'reason not given';
  const running: string[] = [];
  const idle: { code: string; reason: string }[] = [];
  const missing: string[] = [];
  const escalate: { code: string; slots: number; reason: string }[] = [];
  const before = slots.filter((h) => h <= hourSlot).sort((a, b) => b - a);
  for (const m of machines) {
    const e = by.get(`${m.id}|${hourSlot}`);
    let reason: string;
    if (e && e.status === 'RUNNING') {
      running.push(m.code);
      continue;
    } else if (e) {
      reason = reasonOf(e);
      idle.push({ code: m.code, reason });
    } else if (m.breakdown) {
      reason = `breakdown – ${m.breakdown}`;
      idle.push({ code: m.code, reason });
    } else {
      reason = 'no hourly entry';
      missing.push(m.code);
    }
    // consecutive slots (this one backwards) without RUNNING
    let n = 0;
    for (const h of before) {
      const x = by.get(`${m.id}|${h}`);
      if (x && x.status === 'RUNNING') break;
      n++;
    }
    if (escalateAfter > 0 && n >= escalateAfter) escalate.push({ code: m.code, slots: n, reason });
  }
  const noProduction = running.length === 0 && machines.length > 0;
  const lines: string[] = [];
  lines.push(`Ceebuild – hourly machine check ${date} ${slotLabel(hourSlot)}`);
  if (noProduction) lines.push('*No ongoing production.*');
  lines.push(`Running: ${running.length ? running.join(', ') : 'none'}`);
  if (idle.length) lines.push(`Idle: ${idle.map((i) => `${i.code} (${i.reason})`).join('; ')}`);
  if (missing.length) lines.push(`Not entered: ${missing.join(', ')}`);
  const escalationMessage = escalate.length
    ? [`Ceebuild – ESCALATION ${date} ${slotLabel(hourSlot)}`, ...escalate.map((x) => `${x.code}: not running for ${x.slots} hour(s) – ${x.reason}`)].join('\n')
    : null;
  return { date, hourSlot, running, idle, missing, noProduction, message: lines.join('\n'), escalate, escalationMessage };
}

/** Is an alert needed for the slot? Only when something is idle / missing (all running = silent). */
export const alertNeeded = (c: HourlyCheck) => c.idle.length > 0 || c.missing.length > 0;

// ---------------------------------------------------------------- tool life from hourly entries

export interface ToolFact {
  machineId: number;
  lifeQty: number;
  lifeUnit: 'PCS' | 'HOURS' | string;
  fittedOn: string;
  removedOn: string | null;
}

/** Use of a tool since it was fitted: pieces entered (PCS) or running hourly slots (HOURS) on its machine. */
export function toolLifeUsed(tool: ToolFact, entries: HourlyEntryFact[]): { used: number; pct: number; left: number } {
  const mine = entries.filter((e) => e.machineId === tool.machineId && e.status === 'RUNNING' && e.date >= tool.fittedOn && (!tool.removedOn || e.date <= tool.removedOn));
  const used = tool.lifeUnit === 'HOURS' ? mine.length : mine.reduce((s, e) => s + (e.pieces ?? 0), 0);
  const pct = tool.lifeQty > 0 ? Math.round((used / tool.lifeQty) * 1000) / 10 : 0;
  return { used, pct, left: Math.max(0, tool.lifeQty - used) };
}

/** Tool status for the alert % (factory_settings.tool_alert_pct). */
export const toolStatus = (pct: number, alertPct: number): 'OK' | 'DUE' | 'OVER' => (pct >= 100 ? 'OVER' : pct >= alertPct ? 'DUE' : 'OK');
