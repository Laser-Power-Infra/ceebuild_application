import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { abnormalTrips, parseLaneSubject, type AbnormalTrip, type FoRow } from '@/lib/freight/lanes';
import { freightChanges, type FreightChange } from '@/lib/freight/review';
import type { RateUsed } from '@/lib/costing/calc';
import { refreshDerivedMasters } from '@/modules/erp/server/import';
import { allRates } from './master';

// Freight Master review (Puja 01-12-2026, Addendum 3 §4 / "Admin override" / "re-cost?"):
// - abnormal freight: trips dropped as lane outliers, listed for review; Approve = used in the lane rate
//   again (lanes re-derived), Reject = stays excluded.
// - Admin lane override: a FREIGHT_LANE cost_rates row with rate type OVERRIDE, reason and valid-till;
//   it wins while valid and expires by itself (calc.ts laneOverrideOn).
// - open dockets whose applied costing used a freight rate that has changed since.

type User = { id?: number | null; name: string };
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const today = () => new Date().toISOString().slice(0, 10);

async function foRows(): Promise<FoRow[]> {
  const since = new Date(Date.UTC(new Date().getUTCFullYear() - 3, 0, 1));
  const fo = await prisma.freightHistory.findMany({
    where: { fromLoc: { contains: 'DHULAGARH', mode: 'insensitive' }, OR: [{ docDate: { gte: since } }, { foDate: { gte: since } }] },
    select: { foNo: true, truckNo: true, fromLoc: true, toLoc: true, toPin: true, vehicleType: true, docDate: true, foDate: true, foRate: true, billAmount: true, netWeight: true },
  });
  return fo.map((x) => ({
    foNo: x.foNo,
    truckNo: x.truckNo,
    fromLoc: x.fromLoc,
    toLoc: x.toLoc,
    toPin: x.toPin,
    vehicleType: x.vehicleType,
    date: ymd(x.docDate ?? x.foDate),
    tripRate: x.foRate ? x.foRate.toNumber() : null,
    billAmount: x.billAmount ? x.billAmount.toNumber() : null,
    netWeight: x.netWeight ? x.netWeight.toNumber() : null,
  }));
}

export interface AbnormalRow extends AbnormalTrip {
  decision: 'APPROVED' | 'REJECTED' | null;
  note: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
}

export async function listAbnormalFreight(): Promise<AbnormalRow[]> {
  const [rows, reviews] = await Promise.all([foRows(), prisma.freightAbnormalReview.findMany()]);
  const trips = abnormalTrips(rows, today());
  const byKey = new Map(reviews.map((r) => [r.tripKey, r]));
  return trips.map((t) => {
    const r = byKey.get(t.key);
    return { ...t, decision: (r?.decision as AbnormalRow['decision']) ?? null, note: r?.note ?? null, decidedBy: r?.decidedByName ?? null, decidedAt: r ? r.decidedAt.toISOString() : null };
  });
}

/** Approve (use in the lane rate) / Reject (keep excluded) an abnormal trip; lanes are derived again. */
export async function reviewAbnormalFreight(key: string, decision: string, note: unknown, user: User) {
  if (decision !== 'APPROVED' && decision !== 'REJECTED') throw new UserError('Decision is Approve or Reject.');
  const n = String(note ?? '').trim().slice(0, 300);
  if (!n) throw new UserError('Give a remark for the review.');
  const trip = abnormalTrips(await foRows(), today()).find((t) => t.key === key);
  if (!trip) throw new UserError('Trip not found in the abnormal-freight list.');
  const prev = await prisma.freightAbnormalReview.findUnique({ where: { tripKey: key } });
  const row = await prisma.freightAbnormalReview.upsert({
    where: { tripKey: key },
    create: { tripKey: key, decision, note: n, lane: `${trip.state.toUpperCase()}|${trip.capacityMt}`, tripRate: trip.tripRate, decidedByName: user.name },
    update: { decision, note: n, decidedByName: user.name, decidedAt: new Date() },
  });
  await prisma.editLog.create({ data: { tableName: 'freight_abnormal_reviews', recordId: row.id, fieldName: 'decision', oldValue: prev ? `${prev.decision}: ${prev.note ?? ''}` : null, newValue: `${decision}: ${n} (${key}, Rs ${trip.tripRate})`, userId: user.id ?? null, userName: user.name } });
  // Approved / un-approved trips change the derived lanes: re-derive now (new rate rows only where changed).
  const derived = await refreshDerivedMasters('FREIGHT', today(), user.name);
  return { ok: true, derivedRates: derived.rates };
}

export interface LaneOverrideRow {
  id: number;
  subject: string;
  value: number;
  reason: string | null;
  validFrom: string;
  validTill: string | null;
  by: string | null;
  active: boolean;
  /** Derived (ERP) rate in force today for the same lane, for comparison. */
  derivedRate: number | null;
}

export async function listLaneOverrides(): Promise<LaneOverrideRow[]> {
  const [rows, derived] = await Promise.all([
    prisma.costRate.findMany({ where: { kind: 'FREIGHT_LANE', rateType: 'OVERRIDE', withdrawnAt: null }, orderBy: { id: 'desc' }, take: 200 }),
    prisma.costRate.findMany({ where: { kind: 'FREIGHT_LANE', withdrawnAt: null, OR: [{ rateType: null }, { rateType: { not: 'OVERRIDE' } }] }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] }),
  ]);
  const t = today();
  return rows.map((r) => {
    const from = ymd(r.effectiveFrom)!;
    const till = ymd(r.validTo);
    const d = derived.find((x) => x.subject === r.subject && ymd(x.effectiveFrom)! <= t);
    return { id: r.id, subject: r.subject, value: r.value.toNumber(), reason: r.source, validFrom: from, validTill: till, by: r.createdByName, active: from <= t && (!till || till >= t), derivedRate: d ? d.value.toNumber() : null };
  });
}

/** Admin: override a lane's trip rate (reason + valid-till, mandatory); expires automatically. */
export async function addLaneOverride(input: Record<string, unknown>, user: User) {
  const subject = String(input.subject ?? '').trim().toUpperCase().replace(/\s*\|\s*/g, '|').replace(/\s*MT$/, '');
  if (!parseLaneSubject(subject)) throw new UserError('Lane is STATE|truck MT, e.g. BIHAR|16.');
  const value = Number(input.value);
  if (!(value > 0 && value < 1e7)) throw new UserError('Enter the trip rate in Rs.');
  const reason = String(input.reason ?? '').trim().slice(0, 250);
  if (!reason) throw new UserError('Give the reason for the override.');
  const from = String(input.validFrom ?? '').trim() || today();
  const till = String(input.validTill ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(till)) throw new UserError('Valid from / valid till are dates (yyyy-mm-dd); valid till is required.');
  if (till < from) throw new UserError('Valid till must be on or after valid from.');
  const r = await prisma.costRate.create({
    data: {
      kind: 'FREIGHT_LANE',
      subject,
      value,
      unit: 'Rs/trip',
      effectiveFrom: new Date(`${from}T00:00:00Z`),
      validTo: new Date(`${till}T00:00:00Z`),
      rateType: 'OVERRIDE',
      owner: 'Admin',
      source: `Admin override: ${reason}`,
      createdById: user.id ?? null,
      createdByName: user.name,
    },
  });
  await prisma.editLog.create({ data: { tableName: 'cost_rates', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ kind: 'FREIGHT_LANE', subject, value, rateType: 'OVERRIDE', from, till, reason }), userId: user.id ?? null, userName: user.name } });
  return { id: r.id };
}

/** Admin: end an override today (it stays on record, the derived rate applies from tomorrow). */
export async function endLaneOverride(id: number, user: User) {
  const r = await prisma.costRate.findUnique({ where: { id } });
  if (!r || r.kind !== 'FREIGHT_LANE' || r.rateType !== 'OVERRIDE') throw new UserError('Override not found.');
  const t = new Date(`${today()}T00:00:00Z`);
  const end = r.effectiveFrom > t ? r.effectiveFrom : t;
  await prisma.costRate.update({ where: { id }, data: { validTo: end } });
  await prisma.editLog.create({ data: { tableName: 'cost_rates', recordId: id, fieldName: 'valid_to', oldValue: ymd(r.validTo), newValue: ymd(end), userId: user.id ?? null, userName: user.name } });
  return { ok: true };
}

export interface DocketFreightChange {
  docketId: number;
  docketNo: string | null;
  partyName: string | null;
  itemId: number;
  item: string | null;
  costingId: number;
  quoteDate: string;
  changes: FreightChange[];
}

/** Open dockets (no PO, no offer sent) whose applied costing used a freight rate that has changed. */
export async function docketsWithFreightChange(): Promise<DocketFreightChange[]> {
  const since = new Date(Date.now() - 180 * 86400000);
  const costings = await prisma.itemCosting.findMany({ where: { applied: true, createdAt: { gte: since }, docketId: { not: null } }, orderBy: { id: 'desc' }, select: { id: true, itemId: true, docketId: true, quoteDate: true, detail: true } });
  const latest = new Map<number, (typeof costings)[number]>();
  for (const c of costings) if (!latest.has(c.itemId)) latest.set(c.itemId, c);
  const docketIds = [...new Set([...latest.values()].map((c) => c.docketId!))];
  if (!docketIds.length) return [];
  const [orders, sent, sends, dockets, items, rates] = await Promise.all([
    prisma.order.findMany({ where: { docketId: { in: docketIds } }, select: { docketId: true } }),
    prisma.quotationSnapshot.findMany({ where: { docketId: { in: docketIds }, status: 'SENT' }, select: { docketId: true } }),
    prisma.offerSend.findMany({ where: { docketId: { in: docketIds }, status: 'SENT' }, select: { docketId: true } }),
    prisma.dockerPartyName.findMany({ where: { id: { in: docketIds } }, select: { id: true, docketNoQtnNo: true, partyName: true } }),
    prisma.itemTable.findMany({ where: { id: { in: [...latest.keys()] } }, select: { id: true, itemNameParty: true, ourItemName: true } }),
    allRates(),
  ]);
  const closed = new Set([...orders, ...sent, ...sends].map((x) => x.docketId));
  const t = today();
  const out: DocketFreightChange[] = [];
  for (const c of latest.values()) {
    if (closed.has(c.docketId!)) continue;
    const used = (c.detail as { ratesUsed?: RateUsed[] } | null)?.ratesUsed ?? [];
    const changes = freightChanges(used, rates, t);
    if (!changes.length) continue;
    const d = dockets.find((x) => x.id === c.docketId);
    const it = items.find((x) => x.id === c.itemId);
    out.push({ docketId: c.docketId!, docketNo: d?.docketNoQtnNo ?? null, partyName: d?.partyName ?? null, itemId: c.itemId, item: it?.itemNameParty ?? it?.ourItemName ?? null, costingId: c.id, quoteDate: ymd(c.quoteDate)!, changes });
  }
  return out;
}

