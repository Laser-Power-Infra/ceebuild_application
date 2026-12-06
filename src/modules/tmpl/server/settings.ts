import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';

/**
 * Template-partials settings (tmpl_settings, one row, seeded by migration 20261204000000_template_partials):
 * galvanising lot prefix / start date, zinc vs norm tolerance, pick-up band, own-vehicle trips per day,
 * hourly escalation minutes + recipients, QC Email PDF auto-send (default OFF) + recipients.
 */

export interface TmplSettingsView {
  galvLotPrefix: string;
  galvLotFrom: string;
  zincNormTolPct: number;
  galvPickupBandPct: number;
  ownVehicleMaxTripsDay: number;
  hourlySatyaMin: number;
  hourlyPujaMin: number;
  hourlySatyaTo: string[];
  hourlyPujaTo: string[];
  qcEmailAutoSend: boolean;
  qcEmailTo: string | null;
  updatedByName: string | null;
}

export const TMPL_DEFAULTS: TmplSettingsView = {
  galvLotPrefix: 'G-',
  galvLotFrom: '2026-12-01',
  zincNormTolPct: 0.5,
  galvPickupBandPct: 1,
  ownVehicleMaxTripsDay: 2,
  hourlySatyaMin: 15,
  hourlyPujaMin: 60,
  hourlySatyaTo: [],
  hourlyPujaTo: [],
  qcEmailAutoSend: false,
  qcEmailTo: null,
  updatedByName: null,
};

export async function getTmplSettings(): Promise<TmplSettingsView> {
  const s = await prisma.tmplSettings.findUnique({ where: { id: 1 } }).catch(() => null);
  if (!s) return TMPL_DEFAULTS;
  return {
    galvLotPrefix: s.galvLotPrefix,
    galvLotFrom: s.galvLotFrom.toISOString().slice(0, 10),
    zincNormTolPct: Number(s.zincNormTolPct),
    galvPickupBandPct: Number(s.galvPickupBandPct),
    ownVehicleMaxTripsDay: s.ownVehicleMaxTripsDay,
    hourlySatyaMin: s.hourlySatyaMin,
    hourlyPujaMin: s.hourlyPujaMin,
    hourlySatyaTo: s.hourlySatyaTo,
    hourlyPujaTo: s.hourlyPujaTo,
    qcEmailAutoSend: s.qcEmailAutoSend,
    qcEmailTo: s.qcEmailTo,
    updatedByName: s.updatedByName,
  };
}

const list = (v: unknown) =>
  String(v ?? '')
    .split(/[;,\s]+/)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 10);
function numIn(v: unknown, label: string, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new UserError(`${label} must be between ${min} and ${max}.`);
  return n;
}

/** Admin: save the settings (edit_logs per changed field). */
export async function saveTmplSettings(input: Record<string, unknown>, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can change these settings.');
  const before = await getTmplSettings();
  const from = String(input.galvLotFrom ?? before.galvLotFrom);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new UserError('Lot numbering from: give a date.');
  const satya = Math.round(numIn(input.hourlySatyaMin ?? before.hourlySatyaMin, 'Escalate to Satya after (min)', 1, 600));
  const puja = Math.round(numIn(input.hourlyPujaMin ?? before.hourlyPujaMin, 'Escalate to Puja after (min)', 1, 1440));
  if (puja <= satya) throw new UserError('The escalation to Puja must come after the one to Satya.');
  const data = {
    galvLotPrefix: String(input.galvLotPrefix ?? before.galvLotPrefix).trim().slice(0, 10) || 'G-',
    galvLotFrom: new Date(`${from}T00:00:00Z`),
    zincNormTolPct: numIn(input.zincNormTolPct ?? before.zincNormTolPct, 'Zinc vs norm tolerance %', 0, 50),
    galvPickupBandPct: numIn(input.galvPickupBandPct ?? before.galvPickupBandPct, 'Pick-up band (± % points)', 0, 50),
    ownVehicleMaxTripsDay: Math.round(numIn(input.ownVehicleMaxTripsDay ?? before.ownVehicleMaxTripsDay, 'Own vehicle trips per day', 0, 20)),
    hourlySatyaMin: satya,
    hourlyPujaMin: puja,
    hourlySatyaTo: input.hourlySatyaTo === undefined ? before.hourlySatyaTo : list(input.hourlySatyaTo),
    hourlyPujaTo: input.hourlyPujaTo === undefined ? before.hourlyPujaTo : list(input.hourlyPujaTo),
    qcEmailAutoSend: input.qcEmailAutoSend === 'on' || input.qcEmailAutoSend === true,
    qcEmailTo: list(input.qcEmailTo).filter((x) => /@/.test(x)).join(', ') || null,
    updatedByName: user.name,
    updatedAt: new Date(),
  };
  await prisma.$transaction(async (tx) => {
    await tx.tmplSettings.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
    const after: Record<string, unknown> = { ...data, galvLotFrom: from };
    const logs = Object.keys(after)
      .filter((k) => !['updatedByName', 'updatedAt'].includes(k) && JSON.stringify(after[k]) !== JSON.stringify((before as unknown as Record<string, unknown>)[k]))
      .map((k) => ({ tableName: 'tmpl_settings', recordId: 1, fieldName: k, oldValue: JSON.stringify((before as unknown as Record<string, unknown>)[k]), newValue: JSON.stringify(after[k]), ...auditUser(user) }));
    if (logs.length) await tx.editLog.createMany({ data: logs });
  });
}
