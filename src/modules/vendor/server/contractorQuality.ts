import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { contractorQuality, type ContractorQuality } from '@/lib/vendor/contractorQuality';
import { d10, logEdit, numOf, obj, optNum, reqDate, reqNum, str } from '@/modules/registers/server/parse';

// Contractor quality (Puja 01-12-2026, items 18 and 20, rule D29): rework orders against the responsible
// fabrication contractor, scrap / rejection booked per contractor and period, allowed % vs actual.

const sql = Prisma.sql;
const TYPES = ['FAB_CONTRACTOR', 'JOB_WORKER'];

export interface ContractorRow extends ContractorQuality {
  partyId: number;
  name: string;
  vendorTypes: string[];
}
export interface ScrapEntryView {
  id: number;
  partyId: number;
  party: string;
  periodFrom: string;
  periodTo: string;
  poNumber: string | null;
  inputKg: number;
  scrapKg: number;
  rejectionKg: number;
  source: string | null;
  remarks: string | null;
  createdByName: string | null;
}
export interface ReworkAssignView {
  id: number;
  reworkNo: string;
  parentPo: string;
  reason: string;
  status: string;
  totalWtKg: number | null;
  contractorPartyId: number | null;
  jobWorker: string | null;
  createdAt: string;
}

async function d29Threshold(): Promise<number | null> {
  const r = await prisma.$queryRaw<{ t: number | null }[]>(sql`SELECT threshold_pct::float AS t FROM legacy_diff_rules WHERE code = 'D29'`).catch(() => []);
  return r[0]?.t ?? null;
}

export async function contractorQualityReport(from: string | null, to: string | null) {
  const [parties, entries, reworks, d29] = await Promise.all([
    prisma.partyMaster.findMany({ where: { vendorTypes: { hasSome: TYPES } }, orderBy: { name: 'asc' }, select: { id: true, name: true, vendorTypes: true, allowedScrapPct: true, allowedRejectionPct: true } }),
    prisma.contractorScrapEntry.findMany({
      where: { ...(from ? { periodTo: { gte: new Date(`${from}T00:00:00Z`) } } : {}), ...(to ? { periodFrom: { lte: new Date(`${to}T00:00:00Z`) } } : {}) },
      orderBy: [{ periodFrom: 'desc' }, { id: 'desc' }],
    }),
    prisma.$queryRaw<{ id: number; rework_no: string; parent_po: string; reason: string; status: string; total_wt_kg: number | null; contractor_party_id: number | null; job_worker: string | null; created_at: Date }[]>(sql`
      SELECT r.id, r.rework_no, p.po_number AS parent_po, r.reason, r.status, r.total_wt_kg::float AS total_wt_kg, r.contractor_party_id, r.job_worker, r.created_at
      FROM rework_orders r JOIN orders p ON p.id = r.parent_order_id ORDER BY r.id DESC`),
    d29Threshold(),
  ]);
  const inRange = (d: Date) => (!from || d10(d)! >= from) && (!to || d10(d)! <= to);
  const orderIds = [...new Set(entries.map((e) => e.orderId).filter((x): x is number => x !== null))];
  const pos = new Map((await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true } })).map((o) => [o.id, o.poNumber]));
  const names = new Map(parties.map((p) => [p.id, p.name]));
  const rows: ContractorRow[] = parties.map((p) => ({
    partyId: p.id,
    name: p.name,
    vendorTypes: p.vendorTypes,
    ...contractorQuality(
      entries.filter((e) => e.partyId === p.id).map((e) => ({ inputKg: e.inputKg.toNumber(), scrapKg: e.scrapKg.toNumber(), rejectionKg: e.rejectionKg.toNumber() })),
      reworks.filter((r) => r.contractor_party_id === p.id && inRange(r.created_at)).map((r) => ({ kg: r.total_wt_kg })),
      { scrapPct: numOf(p.allowedScrapPct), rejectionPct: numOf(p.allowedRejectionPct) },
      d29,
    ),
  }));
  return {
    d29ThresholdPct: d29,
    rows,
    entries: entries.map(
      (e): ScrapEntryView => ({
        id: e.id,
        partyId: e.partyId,
        party: names.get(e.partyId) ?? `#${e.partyId}`,
        periodFrom: d10(e.periodFrom)!,
        periodTo: d10(e.periodTo)!,
        poNumber: e.orderId ? pos.get(e.orderId) ?? null : null,
        inputKg: e.inputKg.toNumber(),
        scrapKg: e.scrapKg.toNumber(),
        rejectionKg: e.rejectionKg.toNumber(),
        source: e.source,
        remarks: e.remarks,
        createdByName: e.createdByName,
      }),
    ),
    reworks: reworks.map(
      (r): ReworkAssignView => ({
        id: r.id,
        reworkNo: r.rework_no,
        parentPo: r.parent_po,
        reason: r.reason,
        status: r.status,
        totalWtKg: r.total_wt_kg,
        contractorPartyId: r.contractor_party_id,
        jobWorker: r.job_worker,
        createdAt: d10(r.created_at)!,
      }),
    ),
    contractors: parties.filter((p) => p.vendorTypes.includes('FAB_CONTRACTOR')).map((p) => ({ id: p.id, name: p.name })),
  };
}

async function requireContractor(tx: Prisma.TransactionClient, id: unknown, fabOnly: boolean) {
  const pid = Number(id);
  if (!Number.isInteger(pid) || pid <= 0) throw new UserError('Choose the contractor from the vendor master.');
  const p = await tx.partyMaster.findUnique({ where: { id: pid }, select: { id: true, name: true, vendorTypes: true } });
  if (!p) throw new UserError('Contractor not found.');
  if (fabOnly ? !p.vendorTypes.includes('FAB_CONTRACTOR') : !p.vendorTypes.some((t) => TYPES.includes(t))) throw new UserError(`${p.name} is not a fabrication contractor in the vendor master.`);
  return p;
}

/** Rework order -> the responsible fabrication contractor (blank clears it). */
export async function setReworkContractor(reworkId: number, partyId: unknown, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const r = await tx.reworkOrder.findUnique({ where: { id: reworkId }, select: { id: true, contractorPartyId: true } });
    if (!r) throw new UserError('Rework order not found.');
    const p = partyId === null || partyId === undefined || partyId === '' ? null : await requireContractor(tx, partyId, true);
    await tx.reworkOrder.update({ where: { id: reworkId }, data: { contractorPartyId: p?.id ?? null } });
    await logEdit(tx, user, 'rework_orders', reworkId, 'contractor_party_id', r.contractorPartyId, p ? `${p.id} ${p.name}` : null);
    return { id: reworkId };
  });
}

/** Allowed scrap / rejection % of a contractor (blank = D29 threshold / not set). */
export async function setAllowedPct(partyId: number, raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const scrap = optNum(i.allowedScrapPct, 'Allowed scrap %', { max: 100 });
  const rej = optNum(i.allowedRejectionPct, 'Allowed rejection %', { max: 100 });
  return prisma.$transaction(async (tx) => {
    const p = await requireContractor(tx, partyId, false);
    const before = await tx.partyMaster.findUnique({ where: { id: p.id }, select: { allowedScrapPct: true, allowedRejectionPct: true } });
    await tx.partyMaster.update({ where: { id: p.id }, data: { allowedScrapPct: scrap, allowedRejectionPct: rej } });
    await logEdit(tx, user, 'party_master', p.id, 'allowed_scrap_rejection_pct', { scrap: numOf(before?.allowedScrapPct), rej: numOf(before?.allowedRejectionPct) }, { scrap, rej });
    return { id: p.id };
  });
}

/** Scrap / rejection booked for a contractor and period (input kg = RM issued / processed by him). */
export async function addScrapEntry(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const periodFrom = reqDate(i.periodFrom, 'Period from');
  const periodTo = reqDate(i.periodTo, 'Period to');
  if (periodTo < periodFrom) throw new UserError('"Period to" is before "Period from".');
  const inputKg = reqNum(i.inputKg, 'Input kg', { max: 1e8 });
  if (inputKg <= 0) throw new UserError('Input kg must be above 0.');
  const scrapKg = optNum(i.scrapKg, 'Scrap kg', { max: 1e8 }) ?? 0;
  const rejectionKg = optNum(i.rejectionKg, 'Rejection kg', { max: 1e8 }) ?? 0;
  if (scrapKg + rejectionKg > inputKg) throw new UserError('Scrap + rejection cannot exceed the input kg.');
  return prisma.$transaction(async (tx) => {
    const p = await requireContractor(tx, i.partyId, false);
    let orderId: number | null = null;
    const po = str(i.poNumber, 100);
    if (po) {
      const o = await tx.order.findFirst({ where: { poNumber: { equals: po, mode: 'insensitive' } }, select: { id: true } });
      if (!o) throw new UserError(`PO "${po}" is not in the orders list.`);
      orderId = o.id;
    }
    const row = await tx.contractorScrapEntry.create({
      data: { partyId: p.id, periodFrom, periodTo, orderId, inputKg, scrapKg, rejectionKg, source: str(i.source, 100) ?? 'Manual', remarks: str(i.remarks, 300), createdByName: user.name },
    });
    await logEdit(tx, user, 'contractor_scrap_entries', row.id, 'CREATED', null, { party: p.name, from: d10(periodFrom), to: d10(periodTo), inputKg, scrapKg, rejectionKg });
    return { id: row.id };
  });
}

export async function deleteScrapEntry(id: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const r = await tx.contractorScrapEntry.findUnique({ where: { id } });
    if (!r) throw new UserError('Entry not found.');
    await tx.contractorScrapEntry.delete({ where: { id } });
    await logEdit(tx, user, 'contractor_scrap_entries', id, 'DELETED', { party: r.partyId, inputKg: r.inputKg.toNumber(), scrapKg: r.scrapKg.toNumber(), rejectionKg: r.rejectionKg.toNumber() }, null);
    return { id };
  });
}
