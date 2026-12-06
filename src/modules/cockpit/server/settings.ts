import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError, auditUser } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import type { ForecastSettings } from '@/lib/cockpit/forecast';
import { getPlanSettings } from '@/modules/settings/server';
import type { CockpitSettingsView } from '../types';

const FIELDS: (keyof CockpitSettingsView)[] = [
  'rmDefaultDays',
  'defaultDailyKg',
  'galvDefaultDays',
  'inspectionNoticeWd',
  'inspectionVisitDays',
  'dispatchDays',
  'amberDays',
  'actionAmberDays',
  'followupFlagWd',
  'outputWindowDays',
  'priorityLowSlackDays',
  'dataStaleDays',
];

/** cockpit_settings.data_stale_days (migration 20261209100000_home_tiles); read apart so a server without the
 *  migration still opens the cockpit – the column default (2) is used until then. */
async function dataStaleDays(): Promise<number> {
  const r = await prisma.$queryRawUnsafe<{ d: number }[]>('SELECT data_stale_days AS d FROM cockpit_settings WHERE id = 1').catch(() => null);
  return r?.[0]?.d ?? 2;
}

export async function getCockpitSettings(): Promise<CockpitSettingsView> {
  const [r, staleDays] = await Promise.all([prisma.cockpitSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} }), dataStaleDays()]);
  return {
    rmDefaultDays: r.rmDefaultDays,
    defaultDailyKg: r.defaultDailyKg.toNumber(),
    galvDefaultDays: r.galvDefaultDays,
    inspectionNoticeWd: r.inspectionNoticeWd,
    inspectionVisitDays: r.inspectionVisitDays,
    dispatchDays: r.dispatchDays,
    amberDays: r.amberDays,
    actionAmberDays: r.actionAmberDays,
    followupFlagWd: r.followupFlagWd,
    outputWindowDays: r.outputWindowDays,
    priorityLowSlackDays: r.priorityLowSlackDays,
    dataStaleDays: staleDays,
  };
}

export async function forecastSettings(s?: CockpitSettingsView): Promise<ForecastSettings> {
  const [c, plan] = await Promise.all([s ?? getCockpitSettings(), getPlanSettings().catch(() => null)]);
  return {
    rmDefaultDays: c.rmDefaultDays,
    defaultDailyKg: c.defaultDailyKg,
    galvDefaultDays: c.galvDefaultDays,
    inspectionNoticeWd: c.inspectionNoticeWd,
    inspectionVisitDays: c.inspectionVisitDays,
    dispatchDays: c.dispatchDays,
    amberDays: c.amberDays,
    workDaysPerWeek: plan?.workDaysPerWeek ?? 6,
  };
}

/** Save the cockpit defaults (Admin); every changed value is written to edit_logs. */
export async function saveCockpitSettings(input: Record<string, unknown>, user: AuthUser) {
  const before = await getCockpitSettings();
  const data: Partial<Record<keyof CockpitSettingsView, number>> = {};
  for (const f of FIELDS) {
    if (input[f] === undefined || input[f] === '') continue;
    const n = Number(input[f]);
    if (!Number.isFinite(n) || n < 0 || n > 100000) throw new UserError(`${f}: enter a number between 0 and 100000`);
    if (n !== before[f]) data[f] = f === 'defaultDailyKg' ? n : Math.round(n);
  }
  if (!Object.keys(data).length) return before;
  await prisma.$transaction(async (tx) => {
    const { dataStaleDays: stale, ...rest } = data;
    await tx.cockpitSettings.update({ where: { id: 1 }, data: { ...rest, updatedByName: user.name, updatedAt: new Date() } });
    if (stale !== undefined) await tx.$executeRawUnsafe('UPDATE cockpit_settings SET data_stale_days = $1 WHERE id = 1', stale);
    await tx.editLog.createMany({
      data: Object.entries(data).map(([k, v]) => ({
        tableName: 'cockpit_settings',
        recordId: 1,
        fieldName: k,
        oldValue: String(before[k as keyof CockpitSettingsView]),
        newValue: String(v),
        ...auditUser(user),
      })),
    });
  });
  return getCockpitSettings();
}
