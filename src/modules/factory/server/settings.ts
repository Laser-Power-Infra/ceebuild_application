import 'server-only';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import type { ShiftConfig } from '@/lib/factory/hourly';
import { logEdit, numOf, obj, str } from '@/modules/registers/server/parse';

// Factory settings (single row id = 1, seeded by the migration). Recipients / maintenance person / hourly entry
// user are "pending input" until management gives them; WhatsApp auto-send defaults OFF.

export interface FactorySettingsView {
  shiftStartHour: number;
  shiftEndHour: number;
  skipHours: number[];
  offWeekdays: number[];
  hourlyGraceMinutes: number;
  hourlyEntryUser: string | null;
  hourlyAutoSend: boolean;
  hourlyRecipients: string[];
  escalateAfterSlots: number;
  escalationRecipients: string[];
  calibrationLeadDays: number;
  calibrationRecipients: string[];
  maintenancePerson: string | null;
  toolAlertPct: number;
  updatedByName: string | null;
}

const DEFAULTS: FactorySettingsView = {
  shiftStartHour: 8,
  shiftEndHour: 20,
  skipHours: [],
  offWeekdays: [0],
  hourlyGraceMinutes: 15,
  hourlyEntryUser: null,
  hourlyAutoSend: false,
  hourlyRecipients: [],
  escalateAfterSlots: 2,
  escalationRecipients: [],
  calibrationLeadDays: 15,
  calibrationRecipients: [],
  maintenancePerson: null,
  toolAlertPct: 90,
  updatedByName: null,
};

/** `strict` (the settings screen): a failed read is an error, never the defaults – else Save would write the defaults over the real values. */
export async function getFactorySettings(strict = false): Promise<FactorySettingsView> {
  const q = prisma.factorySettings.findUnique({ where: { id: 1 } });
  const r = strict ? await q : await q.catch(() => null);
  if (!r) return DEFAULTS;
  return {
    shiftStartHour: r.shiftStartHour,
    shiftEndHour: r.shiftEndHour,
    skipHours: r.skipHours,
    offWeekdays: r.offWeekdays,
    hourlyGraceMinutes: r.hourlyGraceMinutes,
    hourlyEntryUser: r.hourlyEntryUser,
    hourlyAutoSend: r.hourlyAutoSend,
    hourlyRecipients: r.hourlyRecipients,
    escalateAfterSlots: r.escalateAfterSlots,
    escalationRecipients: r.escalationRecipients,
    calibrationLeadDays: r.calibrationLeadDays,
    calibrationRecipients: r.calibrationRecipients,
    maintenancePerson: r.maintenancePerson,
    toolAlertPct: numOf(r.toolAlertPct) ?? 90,
    updatedByName: r.updatedByName,
  };
}

export const shiftConfigOf = (s: FactorySettingsView): ShiftConfig => ({
  shiftStartHour: s.shiftStartHour,
  shiftEndHour: s.shiftEndHour,
  skipHours: s.skipHours,
  offWeekdays: s.offWeekdays,
  graceMinutes: s.hourlyGraceMinutes,
});

const intList = (v: unknown, lo: number, hi: number, label: string) => {
  const parts = (Array.isArray(v) ? v : String(v ?? '').split(/[,\s]+/)).map((x) => String(x).trim()).filter(Boolean);
  const out = parts.map(Number);
  if (out.some((n) => !Number.isInteger(n) || n < lo || n > hi)) throw new UserError(`${label}: whole numbers ${lo}–${hi}, comma separated.`);
  return [...new Set(out)].sort((a, b) => a - b);
};
const strList = (v: unknown) =>
  [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/[,;\n]/)).map((x) => String(x).trim()).filter(Boolean))].slice(0, 20);
const int = (v: unknown, lo: number, hi: number, label: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new UserError(`${label} must be a whole number ${lo}–${hi}.`);
  return n;
};

/** Admin: save the factory settings (every changed field logged). */
export async function updateFactorySettings(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const cur = await getFactorySettings();
  const next: FactorySettingsView = { ...cur };
  if ('shiftStartHour' in i) next.shiftStartHour = int(i.shiftStartHour, 0, 23, 'Shift start hour');
  if ('shiftEndHour' in i) next.shiftEndHour = int(i.shiftEndHour, 1, 24, 'Shift end hour');
  if (next.shiftEndHour <= next.shiftStartHour) throw new UserError('Shift end must be after shift start.');
  if ('skipHours' in i) next.skipHours = intList(i.skipHours, 0, 23, 'Skipped hours');
  if ('offWeekdays' in i) next.offWeekdays = intList(i.offWeekdays, 0, 6, 'Off weekdays (0 = Sunday)');
  if ('hourlyGraceMinutes' in i) next.hourlyGraceMinutes = int(i.hourlyGraceMinutes, 0, 59, 'Grace minutes');
  if ('hourlyEntryUser' in i) next.hourlyEntryUser = str(i.hourlyEntryUser, 100);
  if ('hourlyAutoSend' in i) next.hourlyAutoSend = i.hourlyAutoSend === true || i.hourlyAutoSend === 'true';
  if ('hourlyRecipients' in i) next.hourlyRecipients = strList(i.hourlyRecipients);
  if ('escalateAfterSlots' in i) next.escalateAfterSlots = int(i.escalateAfterSlots, 0, 12, 'Escalate after (hours)');
  if ('escalationRecipients' in i) next.escalationRecipients = strList(i.escalationRecipients);
  if ('calibrationLeadDays' in i) next.calibrationLeadDays = int(i.calibrationLeadDays, 0, 180, 'Calibration lead days');
  if ('calibrationRecipients' in i) next.calibrationRecipients = strList(i.calibrationRecipients);
  if ('maintenancePerson' in i) next.maintenancePerson = str(i.maintenancePerson, 100);
  if ('toolAlertPct' in i) next.toolAlertPct = int(i.toolAlertPct, 1, 100, 'Tool alert %');
  const { updatedByName: _u, ...data } = next;
  void _u;
  await prisma.factorySettings.upsert({ where: { id: 1 }, create: { id: 1, ...data, updatedByName: user.name }, update: { ...data, updatedByName: user.name } });
  for (const [k, v] of Object.entries(data)) {
    const old = (cur as unknown as Record<string, unknown>)[k];
    if (JSON.stringify(old) !== JSON.stringify(v)) await logEdit(prisma, user, 'factory_settings', 1, k, old ?? null, v ?? null);
  }
  return { ok: true };
}

// ---------------------------------------------------------------- idle reasons (editable master)

export async function listIdleReasons(all = false) {
  return prisma.idleReason.findMany({ where: all ? {} : { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] });
}

export async function saveIdleReason(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const code = String(i.code ?? '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 40);
  const label = str(i.label, 120);
  if (!code || !label) throw new UserError('Code and label are required.');
  const active = !(i.active === false || i.active === 'false');
  const sortOrder = Number.isInteger(Number(i.sortOrder)) ? Number(i.sortOrder) : 0;
  const before = await prisma.idleReason.findUnique({ where: { code } });
  const row = await prisma.idleReason.upsert({ where: { code }, create: { code, label, active, sortOrder }, update: { label, active, sortOrder } });
  await logEdit(prisma, user, 'idle_reasons', row.id, 'ALL_FIELDS', before ? { label: before.label, active: before.active } : 'NONE (New Record)', { label, active, sortOrder });
  return { id: row.id };
}
