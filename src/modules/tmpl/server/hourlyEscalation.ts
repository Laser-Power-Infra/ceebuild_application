import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { waQueue } from '@/lib/wa/outbox';
import { istClock, shiftSlots } from '@/lib/factory/hourly';
import { escalationText, hourlyEscalations } from '@/lib/tmpl/rules';
import { getFactorySettings, shiftConfigOf } from '@/modules/factory/server/settings';
import { getTmplSettings } from './settings';

/**
 * SAT-03 escalation (template: "No entry by +15 min -> Satya; +60 min -> Puja"). Scheduler job
 * "hourly-escalation" (every 5 min): for today's shift slots, machines without an hourly entry; once per
 * slot and level (hourly_alert_log levels NO_ENTRY_SATYA / NO_ENTRY_PUJA). Minutes and numbers from
 * tmpl_settings; sent only when Factory Settings "hourly auto-send" is ON (else logged "would send").
 */
export async function runHourlyEscalation(opts: { now?: Date; dryRun?: boolean; send?: (to: string[], text: string) => Promise<{ ok: boolean; error?: string }[]> } = {}) {
  const [fs, ts] = await Promise.all([getFactorySettings(), getTmplSettings()]);
  const cfg = shiftConfigOf(fs);
  const now = istClock(opts.now ?? new Date());
  if (cfg.offWeekdays.includes(now.weekday)) return { checked: false, reason: 'Off day (Factory Settings).', alerts: [] };
  const day = new Date(`${now.date}T00:00:00Z`);
  const [machines, entries] = await Promise.all([
    prisma.machine.findMany({ where: { active: true }, select: { id: true, code: true } }),
    prisma.machineHourlyEntry.findMany({ where: { entryDate: day, deletedAt: null }, select: { machineId: true, hourSlot: true } }),
  ]);
  const list = hourlyEscalations({ nowMinutes: now.hour * 60 + now.minute, slots: shiftSlots(cfg), machines, entered: entries, satyaMin: ts.hourlySatyaMin, pujaMin: ts.hourlyPujaMin });
  const out: { hourSlot: number; level: string; missing: string[]; sent: boolean; wouldSend: boolean; duplicate: boolean }[] = [];
  if (opts.dryRun) return { checked: true, date: now.date, alerts: list.map((e) => ({ ...e, sent: false, wouldSend: true, duplicate: false })) };
  const send = opts.send ?? ((to: string[], text: string) => waQueue(to, text, { kind: 'HOURLY_ESCALATION', urgent: true }));
  for (const e of list) {
    const level = e.level === 'PUJA' ? 'NO_ENTRY_PUJA' : 'NO_ENTRY_SATYA';
    const exists = await prisma.hourlyAlertLog.findUnique({ where: { entryDate_hourSlot_level: { entryDate: day, hourSlot: e.hourSlot, level } } });
    if (exists) {
      out.push({ hourSlot: e.hourSlot, level, missing: e.missing, sent: exists.sent, wouldSend: false, duplicate: true });
      continue;
    }
    const to = e.level === 'PUJA' ? ts.hourlyPujaTo : ts.hourlySatyaTo;
    const text = escalationText(now.date, e);
    const canSend = fs.hourlyAutoSend && to.length > 0;
    let sent = false;
    let result: unknown = { wouldSend: true, reason: to.length ? 'auto-send OFF' : 'no recipients (tmpl_settings)' };
    if (canSend) {
      try {
        const r = await send(to, text);
        result = r;
        sent = r.some((x) => x.ok);
      } catch (err) {
        result = { error: (err as Error).message };
      }
    }
    await prisma.hourlyAlertLog.create({ data: { entryDate: day, hourSlot: e.hourSlot, level, message: text, recipients: to, sent, result: result as Prisma.InputJsonValue } }).catch(() => null);
    out.push({ hourSlot: e.hourSlot, level, missing: e.missing, sent, wouldSend: !canSend, duplicate: false });
  }
  return { checked: true, date: now.date, alerts: out };
}
