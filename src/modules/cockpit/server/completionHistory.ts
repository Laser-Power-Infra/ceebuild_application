import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { ymd } from '@/lib/cockpit/forecast';
import { forecastShifts, projectReadiness, revisedDateCovers, type ProjectedReadiness, type ReadinessSettings, type ShiftPoint } from '@/lib/cockpit/readiness';
import { getPlanSettings } from '@/modules/settings/server';
import { forecastSettings, getCockpitSettings } from './settings';
import { avgDailyOutputKg, avgGalvTurnaroundDays } from './factory';
import { deliveriesAtRisk } from './deliveries';
import { readinessRisks, type ReadinessRiskRow } from '@/lib/cockpit/deliveryRisk';
import type { DeliveryRisk } from '../types';

/**
 * Expected completion date history + "revised date told to the client" + projected inspection
 * readiness (GAPS_m14 WP1 / WP5, 02-12-2026 r3). The forecast is the cockpit's (deliveries.ts); the
 * scheduler job `completion-forecast-snapshot` stores it once a day in order_forecast_history.
 */

const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const D = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00Z`);
const dOrNull = (v: Date | null | undefined) => (v ? ymd(v) : null);

export interface CompletionSettingsView {
  factoryLeadMinDays: number;
  factoryLeadMaxDays: number;
  callDueFromProjection: boolean;
  snapshotStaleDays: number;
  historyDays: number;
  minShiftDays: number;
  updatedByName: string | null;
}

export async function getCompletionSettings(): Promise<CompletionSettingsView> {
  const r = await prisma.completionDateSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  return {
    factoryLeadMinDays: r.factoryLeadMinDays,
    factoryLeadMaxDays: r.factoryLeadMaxDays,
    callDueFromProjection: r.callDueFromProjection,
    snapshotStaleDays: r.snapshotStaleDays,
    historyDays: r.historyDays,
    minShiftDays: r.minShiftDays,
    updatedByName: r.updatedByName,
  };
}

const NUM_FIELDS = ['factoryLeadMinDays', 'factoryLeadMaxDays', 'snapshotStaleDays', 'historyDays', 'minShiftDays'] as const;

/** Admin; every changed value is written to edit_logs. */
export async function saveCompletionSettings(input: Record<string, unknown>, user: AuthUser): Promise<CompletionSettingsView> {
  const before = await getCompletionSettings();
  const data: Partial<Record<(typeof NUM_FIELDS)[number], number>> & { callDueFromProjection?: boolean } = {};
  for (const f of NUM_FIELDS) {
    if (input[f] === undefined || input[f] === '') continue;
    const n = Number(input[f]);
    if (!Number.isInteger(n) || n < 0 || n > 3650) throw new UserError(`${f}: enter a whole number from 0 to 3650`);
    if (n !== before[f]) data[f] = n;
  }
  if (typeof input.callDueFromProjection === 'boolean' && input.callDueFromProjection !== before.callDueFromProjection) data.callDueFromProjection = input.callDueFromProjection;
  const min = data.factoryLeadMinDays ?? before.factoryLeadMinDays;
  const max = data.factoryLeadMaxDays ?? before.factoryLeadMaxDays;
  if (min > max) throw new UserError('Factory lead: the minimum days cannot be more than the maximum.');
  const keys = Object.keys(data) as (keyof typeof data)[];
  if (!keys.length) return before;
  await prisma.$transaction(async (tx) => {
    await tx.completionDateSettings.update({ where: { id: 1 }, data: { ...data, updatedByName: user.name, updatedAt: new Date() } });
    await tx.editLog.createMany({
      data: keys.map((k) => ({ tableName: 'completion_date_settings', recordId: 1, fieldName: k, oldValue: String(before[k]), newValue: String(data[k]), ...auditUser(user) })),
    });
  });
  return getCompletionSettings();
}

const readinessCfg = (s: CompletionSettingsView): ReadinessSettings => ({ factoryLeadMinDays: s.factoryLeadMinDays, factoryLeadMaxDays: s.factoryLeadMaxDays });

/** The cockpit forecast for every open order / lot, including lots without a due date. */
export async function forecastLotsLive(today = istToday()): Promise<DeliveryRisk[]> {
  const settings = await getCockpitSettings();
  const [cfg, plan, avg, galv] = await Promise.all([
    forecastSettings(settings),
    getPlanSettings(),
    avgDailyOutputKg(settings.outputWindowDays).catch(() => null),
    avgGalvTurnaroundDays().catch(() => null),
  ]);
  const { risks } = await deliveriesAtRisk(cfg, avg ?? settings.defaultDailyKg, galv, plan.diAlertDays, today, { includeNoDue: true });
  return risks;
}

/**
 * The forecast is worked out for ALL open orders together (they share the machines), so opening one order page cost the
 * whole run (order page 27-34 s, Puja 23-12-2026). One run is shared by the pages opened within 60 s; the daily snapshot
 * and the "inform client" checks still read live.
 */
const FORECAST_TTL_MS = 60_000;
let forecastRun: { day: string; at: number; run: Promise<DeliveryRisk[]> } | null = null;
function forecastLotsShared(today: string): Promise<DeliveryRisk[]> {
  if (forecastRun && forecastRun.day === today && Date.now() - forecastRun.at < FORECAST_TTL_MS) return forecastRun.run;
  const mine = { day: today, at: Date.now(), run: forecastLotsLive(today) };
  forecastRun = mine;
  // a failed run is never kept; the 60 s start when the figures are ready
  mine.run.then(() => { mine.at = Date.now(); }, () => { if (forecastRun === mine) forecastRun = null; });
  return mine.run;
}

/** Scheduler job: one row per order / lot for today (re-runs the same day overwrite it). */
export async function snapshotCompletionForecasts(): Promise<{ date: string; lots: number; orders: number; withReadiness: number }> {
  const today = istToday();
  const [lots, s] = await Promise.all([forecastLotsLive(today), getCompletionSettings()]);
  const rc = readinessCfg(s);
  let withReadiness = 0;
  const snap = D(today);
  for (const r of lots) {
    const ready = projectReadiness(r.steps, today, rc);
    if (ready) withReadiness++;
    const stageNote = r.stage ? (r.steps.find((x) => x.stage === r.stage)?.note ?? null) : null;
    const data = {
      lotLabel: r.lot,
      dueDate: r.due ? D(r.due) : null,
      forecastDate: D(r.forecast),
      slipDays: r.slipDays,
      riskStatus: r.status,
      causingStage: r.stage,
      stageNote: stageNote?.slice(0, 300) ?? null,
      readyFrom: ready ? D(ready.readyFrom) : null,
      readyTo: ready ? D(ready.readyTo) : null,
      readyBasis: ready?.basis ?? null,
    };
    await prisma.orderForecastHistory.upsert({
      where: { orderId_lotKey_snapDate: { orderId: r.orderId, lotKey: r.key, snapDate: snap } },
      create: { orderId: r.orderId, lotKey: r.key, snapDate: snap, ...data },
      update: data,
    });
  }
  return { date: today, lots: lots.length, orders: new Set(lots.map((l) => l.orderId)).size, withReadiness };
}

// ------------------------------------------------------------------ order view

export interface RevisedDateView {
  id: number;
  lotKey: string;
  lotLabel: string | null;
  revisedDate: string;
  informedOn: string;
  forecastAtTime: string | null;
  dueAtTime: string | null;
  refMail: string | null;
  toldTo: string | null;
  remarks: string | null;
  toldByName: string;
  createdAt: string;
}

export interface CompletionLotView {
  lotKey: string;
  lot: string;
  due: string | null;
  forecast: string;
  slipDays: number | null;
  status: string;
  stage: string | null;
  readiness: ProjectedReadiness | null;
  /** Latest revised date told to the client for this lot (or the Full PO). */
  told: string | null;
  /** The forecast is past the due date and no told date covers it: "inform client" is open. */
  informOpen: boolean;
  shifts: ShiftPoint[];
}

export interface OrderCompletionView {
  today: string;
  lots: CompletionLotView[];
  revised: RevisedDateView[];
  settings: CompletionSettingsView;
}

const toRevised = (r: Awaited<ReturnType<typeof prisma.orderRevisedDate.findMany>>[number]): RevisedDateView => ({
  id: r.id,
  lotKey: r.lotKey,
  lotLabel: r.lotLabel,
  revisedDate: ymd(r.revisedDate),
  informedOn: ymd(r.informedOn),
  forecastAtTime: dOrNull(r.forecastAtTime),
  dueAtTime: dOrNull(r.dueAtTime),
  refMail: r.refMail,
  toldTo: r.toldTo,
  remarks: r.remarks,
  toldByName: r.toldByName,
  createdAt: r.createdAt.toISOString(),
});

/** Latest told date per lot key (a Full PO entry `o<id>` covers every lot of the order). */
function toldFor(revised: { orderId: number; lotKey: string; revisedDate: Date; informedOn: Date; id: number }[], orderId: number, lotKey: string): string | null {
  const mine = revised
    .filter((r) => r.orderId === orderId && (r.lotKey === lotKey || r.lotKey === `o${orderId}`))
    .sort((a, b) => b.informedOn.getTime() - a.informedOn.getTime() || b.id - a.id);
  return mine.length ? ymd(mine[0].revisedDate) : null;
}

/** Keys (`risk.key`) of late lots whose revised date has been told to the client and still covers the forecast. */
export async function informedRiskKeys(risks: DeliveryRisk[]): Promise<Set<string>> {
  const late = risks.filter((r) => r.slipDays !== null && r.slipDays > 0);
  if (!late.length) return new Set();
  const revised = await prisma.orderRevisedDate.findMany({
    where: { orderId: { in: [...new Set(late.map((r) => r.orderId))] }, deletedAt: null },
    select: { id: true, orderId: true, lotKey: true, revisedDate: true, informedOn: true },
  });
  return new Set(late.filter((r) => revisedDateCovers(toldFor(revised, r.orderId, r.key), r.forecast)).map((r) => r.key));
}

export async function orderCompletionView(orderId: number): Promise<OrderCompletionView> {
  const today = istToday();
  const settings = await getCompletionSettings();
  const since = D(today);
  since.setUTCDate(since.getUTCDate() - Math.max(1, settings.historyDays));
  const [live, hist, revisedRows] = await Promise.all([
    forecastLotsShared(today).then((all) => all.filter((r) => r.orderId === orderId)),
    prisma.orderForecastHistory.findMany({ where: { orderId, snapDate: { gte: since } }, orderBy: { snapDate: 'asc' } }),
    prisma.orderRevisedDate.findMany({ where: { orderId, deletedAt: null }, orderBy: [{ informedOn: 'desc' }, { id: 'desc' }] }),
  ]);
  const rc = readinessCfg(settings);
  const keys = new Map<string, string>();
  for (const r of live) keys.set(r.key, r.lot);
  for (const h of hist) if (!keys.has(h.lotKey)) keys.set(h.lotKey, h.lotLabel);
  const lots: CompletionLotView[] = [];
  for (const [lotKey, label] of keys) {
    const cur = live.find((r) => r.key === lotKey);
    const points = hist
      .filter((h) => h.lotKey === lotKey)
      .map((h) => ({ snapDate: ymd(h.snapDate), forecastDate: ymd(h.forecastDate), dueDate: dOrNull(h.dueDate), slipDays: h.slipDays, stage: h.causingStage }));
    if (cur && !points.some((p) => p.snapDate === today)) points.push({ snapDate: today, forecastDate: cur.forecast, dueDate: cur.due, slipDays: cur.slipDays, stage: cur.stage });
    const last = points[points.length - 1];
    if (!cur && !last) continue;
    const told = toldFor(revisedRows, orderId, lotKey);
    const forecast = cur?.forecast ?? last.forecastDate;
    const slip = cur ? cur.slipDays : last.slipDays;
    lots.push({
      lotKey,
      lot: label,
      due: cur ? cur.due : last.dueDate,
      forecast,
      slipDays: slip,
      status: cur?.status ?? 'grey',
      stage: cur ? cur.stage : last.stage,
      readiness: cur ? projectReadiness(cur.steps, today, rc) : null,
      told,
      informOpen: !!cur && slip !== null && slip > 0 && !revisedDateCovers(told, forecast),
      shifts: forecastShifts(points, settings.minShiftDays),
    });
  }
  lots.sort((a, b) => (a.lotKey.startsWith('o') ? -1 : 0) - (b.lotKey.startsWith('o') ? -1 : 0) || a.lot.localeCompare(b.lot));
  return { today, lots, revised: revisedRows.map(toRevised), settings };
}

// ------------------------------------------------------------------ revised date told to the client

const str = (v: unknown, max: number) => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, max) : null;
};
const date = (v: unknown, label: string, required: boolean) => {
  const t = String(v ?? '').trim();
  if (!t) {
    if (required) throw new UserError(`${label} is required.`);
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(D(t).getTime())) throw new UserError(`${label}: enter a valid date.`);
  return t;
};

export async function recordRevisedDate(orderId: number, input: Record<string, unknown>, user: AuthUser): Promise<RevisedDateView> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
  if (!order) throw new UserError('Order not found.');
  const revised = date(input.revisedDate, 'Revised date given to the client', true)!;
  const today = istToday();
  const informedOn = date(input.informedOn, 'Informed on', false) ?? today;
  if (informedOn > today) throw new UserError('Informed on cannot be in the future.');
  const lotKey = str(input.lotKey, 40) ?? `o${orderId}`;
  if (!/^(o|di)\d+$/.test(lotKey)) throw new UserError('Unknown delivery lot.');
  // The forecast / due at the time of telling, from today's forecast (kept for the record).
  const cur = (await forecastLotsLive(today).catch(() => [])).find((r) => r.orderId === orderId && r.key === lotKey);
  const row = await prisma.$transaction(async (tx) => {
    const r = await tx.orderRevisedDate.create({
      data: {
        orderId,
        lotKey,
        lotLabel: str(input.lotLabel, 80) ?? cur?.lot ?? (lotKey === `o${orderId}` ? 'Full PO' : null),
        revisedDate: D(revised),
        informedOn: D(informedOn),
        forecastAtTime: cur ? D(cur.forecast) : null,
        dueAtTime: cur?.due ? D(cur.due) : null,
        refMail: str(input.refMail, 500),
        toldTo: str(input.toldTo, 200),
        remarks: str(input.remarks, 1000),
        toldById: user.id,
        toldByName: user.name,
      },
    });
    await tx.editLog.create({
      data: {
        tableName: 'order_revised_dates',
        recordId: r.id,
        fieldName: 'ALL_FIELDS',
        oldValue: 'NONE (New Record)',
        newValue: JSON.stringify({ orderId, lotKey, revisedDate: revised, informedOn, refMail: r.refMail, toldTo: r.toldTo }),
        ...auditUser(user),
      },
    });
    return r;
  });
  return toRevised(row);
}

export async function deleteRevisedDate(id: number, reason: unknown, user: AuthUser) {
  const why = str(reason, 500);
  if (!why) throw new UserError('Give a reason for removing this entry.');
  const r = await prisma.orderRevisedDate.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Entry not found.');
  await prisma.$transaction([
    prisma.orderRevisedDate.update({ where: { id }, data: { deletedAt: new Date(), deletedByName: user.name, deleteReason: why } }),
    prisma.editLog.create({ data: { tableName: 'order_revised_dates', recordId: id, fieldName: 'deleted_at', oldValue: null, newValue: `deleted: ${why}`, ...auditUser(user) } }),
  ]);
  return { id };
}

// ------------------------------------------------------------------ inspection readiness

export interface OrderReadiness extends ProjectedReadiness {
  lot: string;
}

/** Live projected readiness of an order (earliest lot with an inspection still to come). */
export async function projectedReadinessForOrder(orderId: number): Promise<OrderReadiness | null> {
  const today = istToday();
  const [lots, s] = await Promise.all([forecastLotsLive(today).then((a) => a.filter((r) => r.orderId === orderId)), getCompletionSettings()]);
  const rc = readinessCfg(s);
  let best: OrderReadiness | null = null;
  for (const r of lots) {
    const p = projectReadiness(r.steps, today, rc);
    if (p && (!best || p.readyFrom < best.readyFrom)) best = { ...p, lot: r.lot };
  }
  return best;
}

// ------------------------------------------------------------------ home "Delivery risk" card (03-12-2026 r4)

/**
 * Orders whose projected readiness is after the committed / latest completion date (revised date told
 * to the client, else the due date), worst first. `lots` = the cockpit forecast incl. lots without due.
 */
export async function readinessRiskCard(lots: DeliveryRisk[], today = istToday()): Promise<ReadinessRiskRow[]> {
  if (!lots.length) return [];
  const [s, revised] = await Promise.all([
    getCompletionSettings(),
    prisma.orderRevisedDate.findMany({
      where: { orderId: { in: [...new Set(lots.map((r) => r.orderId))] }, deletedAt: null },
      select: { id: true, orderId: true, lotKey: true, revisedDate: true, informedOn: true },
    }),
  ]);
  return readinessRisks(lots, (orderId, key) => toldFor(revised, orderId, key), today, readinessCfg(s));
}

/** Cheap: the latest stored projection (the scheduler snapshot) for a new call's readiness default. */
export async function latestSnapshotReadiness(orderId: number): Promise<string | null> {
  const r = await prisma.orderForecastHistory.findFirst({
    where: { orderId, readyTo: { not: null } },
    orderBy: [{ snapDate: 'desc' }, { readyFrom: 'asc' }],
    select: { readyTo: true },
  });
  return r?.readyTo ? ymd(r.readyTo) : null;
}
