import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { partyKey } from '@/lib/legacy/masters';
import { vendorScore, type ScoreWeights, type VendorStats } from '@/lib/vendor/checks';
import { CHECK_LABEL, type CheckCode } from '@/lib/vendor/checks';
import { COMPLIANCE_DOC_TYPES, RATE_BASES, RATE_BASIS_UNIT, VENDOR_DOC_PREFIX, complianceStatus, type RateBasis } from '@/lib/vendor/contractor';
import { vendorGaps } from '@/lib/vendor/merge';
import { mergedVendorIds } from './merge';
import { VENDOR_STATUSES, VENDOR_TYPES, type NoticeView, type VendorDetail, type VendorOption, type VendorPerf, type VendorRow } from '../types';

type Db = typeof prisma | Prisma.TransactionClient;
const sql = Prisma.sql;
const num = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? null : typeof v === 'number' ? v : v.toNumber());
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const DEFAULT_WEIGHTS: ScoreWeights = { discrepancyPct: 0.4, rejectedLotPct: 0.3, delayDays: 20, delayCapDays: 30, responseHours: 10, responseCapHours: 72 };

/** Single settings row (created by the migration). */
export async function getNotifySettings(db: Db = prisma) {
  const s = await db.vendorNotifySettings.findUnique({ where: { id: 1 } });
  if (!s) throw new UserError('Vendor notification settings are missing (vendor_notify_settings row 1).');
  return {
    ...s,
    qtyTolPct: s.qtyTolPct.toNumber(),
    underweightPct: s.underweightPct.toNumber(),
    weights: { ...DEFAULT_WEIGHTS, ...((s.scoreWeights ?? {}) as Partial<ScoreWeights>) },
  };
}
export type NotifySettings = Awaited<ReturnType<typeof getNotifySettings>>;

// ---------------------------------------------------------------- name -> vendor (aliases)

/**
 * Vendor of a free-text name (old supplier / galvaniser spellings): an exact alias first, then the
 * compact party key (legal form, punctuation and state suffixes ignored), then a key prefix match.
 */
export async function resolveVendorByName(db: Db, name: string | null | undefined): Promise<number | null> {
  const n = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!n) return null;
  const alias = await db.partyAlias.findFirst({ where: { alias: { equals: n, mode: 'insensitive' } }, select: { partyId: true } });
  if (alias) return alias.partyId;
  const key = partyKey(n);
  if (!key) return null;
  const exact = await db.partyMaster.findUnique({ where: { partyKey: key }, select: { id: true } });
  if (exact) return exact.id;
  if (key.length < 4) return null;
  const rows = await db.$queryRaw<{ id: number }[]>(sql`SELECT id FROM party_master WHERE cardinality(vendor_types) > 0 AND (party_key LIKE ${key + '%'} OR ${key} LIKE party_key || '%') ORDER BY length(party_key) DESC LIMIT 2`);
  return rows.length === 1 ? rows[0].id : null;
}

/**
 * Same rules as resolveVendorByName, for many names: loads the alias list and the party master once (2 queries) and
 * matches in memory. Speed 24-12-2026: the per-name lookup cost 3-4 Neon round trips (~85 ms each) per Tally party,
 * so /accounts took ~39 s. Returns a sync lookup: name -> { id, vendorTypes } or null.
 */
export async function vendorResolver(db: Db = prisma) {
  const [aliases, parties] = await Promise.all([
    db.partyAlias.findMany({ select: { alias: true, partyId: true }, orderBy: { id: 'asc' } }),
    db.partyMaster.findMany({ select: { id: true, partyKey: true, vendorTypes: true } }),
  ]);
  const byAlias = new Map<string, number>();
  for (const a of aliases) { const k = a.alias.toLowerCase(); if (!byAlias.has(k)) byAlias.set(k, a.partyId); }
  const byKey = new Map(parties.map((p) => [p.partyKey, p]));
  const byId = new Map(parties.map((p) => [p.id, p]));
  const vendors = parties.filter((p) => p.vendorTypes.length > 0);
  const idOf = (name: string | null | undefined): number | null => {
    const n = String(name ?? '').replace(/\s+/g, ' ').trim();
    if (!n) return null;
    const alias = byAlias.get(n.toLowerCase());
    if (alias !== undefined) return alias;
    const key = partyKey(n);
    if (!key) return null;
    const exact = byKey.get(key);
    if (exact) return exact.id;
    if (key.length < 4) return null;
    const hits = vendors.filter((p) => p.partyKey.startsWith(key) || key.startsWith(p.partyKey));
    return hits.length === 1 ? hits[0].id : null;
  };
  return (name: string | null | undefined) => {
    const id = idOf(name);
    return id === null ? null : { id, vendorTypes: byId.get(id)?.vendorTypes ?? [] };
  };
}

/** An active vendor of one of `types` (purchase entries must pick from the master). */
export async function requireVendor(db: Db, id: unknown, types: readonly string[], label = 'Vendor') {
  const vid = Number(id);
  if (!Number.isInteger(vid) || vid <= 0) throw new UserError(`${label}: choose the vendor from the vendor master.`);
  const v = await db.partyMaster.findUnique({ where: { id: vid }, select: { id: true, name: true, vendorTypes: true, vendorStatus: true, vendorCode: true } });
  if (!v || !v.vendorCode) throw new UserError(`${label}: not in the vendor master.`);
  if (types.length && !v.vendorTypes.some((t) => types.includes(t))) throw new UserError(`${label}: ${v.name} is not a ${types.join(' / ').toLowerCase().replace(/_/g, ' ')} in the vendor master.`);
  return v;
}

// ---------------------------------------------------------------- performance (auto)

interface PerfRow {
  vendorId: number;
  receipts: number;
  receiptsDisc: number;
  lots: number;
  lotsRejected: number;
  avgDelay: number | null;
  debit: number | null;
  avgResp: number | null;
}

/** Performance of every vendor (or one): receipts, discrepancies, rejected lots, delay, debit, response. */
export async function vendorPerformance(vendorIds?: number[]): Promise<Map<number, VendorPerf>> {
  const s = await getNotifySettings();
  const filter = vendorIds?.length ? sql`AND r.vendor_id IN (${Prisma.join(vendorIds)})` : sql``;
  const rows = await prisma.$queryRaw<PerfRow[]>(sql`
    WITH rec AS (
      SELECT r.id, r.vendor_id, r.receipt_date FROM rm_receipts r WHERE r.vendor_id IS NOT NULL ${filter}
    ), lot AS (
      SELECT rec.vendor_id, l.decision, GREATEST(0, rec.receipt_date - il.delivery_date) AS delay
      FROM rec JOIN rm_receipt_lots l ON l.receipt_id = rec.id LEFT JOIN rm_indent_lines il ON il.id = l.indent_line_id
    ), nt AS (
      SELECT n.vendor_id, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM vendor_notice_items i WHERE i.notice_id = n.id))::int AS disc,
        sum(n.debit_amount)::float AS debit,
        avg(EXTRACT(EPOCH FROM (n.ack_at - n.created_at)) / 3600) FILTER (WHERE n.ack_at IS NOT NULL)::float AS resp
      FROM vendor_notices n JOIN rec ON rec.id = n.receipt_id GROUP BY n.vendor_id
    )
    SELECT v.vendor_id AS "vendorId", v.receipts, coalesce(nt.disc, 0) AS "receiptsDisc",
      coalesce(lt.lots, 0) AS lots, coalesce(lt.rej, 0) AS "lotsRejected", lt.delay AS "avgDelay", nt.debit, nt.resp AS "avgResp"
    FROM (SELECT vendor_id, count(*)::int AS receipts FROM rec GROUP BY vendor_id) v
    LEFT JOIN (SELECT vendor_id, count(*)::int AS lots, count(*) FILTER (WHERE decision = 'REJECTED')::int AS rej, avg(delay)::float AS delay FROM lot GROUP BY vendor_id) lt ON lt.vendor_id = v.vendor_id
    LEFT JOIN nt ON nt.vendor_id = v.vendor_id`);
  const out = new Map<number, VendorPerf>();
  for (const r of rows) {
    const stats: VendorStats = { receipts: r.receipts, receiptsWithDiscrepancy: r.receiptsDisc, lots: r.lots, lotsRejected: r.lotsRejected, avgDelayDays: r.avgDelay, debitValue: r.debit ?? 0, avgResponseHours: r.avgResp };
    out.set(r.vendorId, {
      receipts: r.receipts,
      receiptsWithDiscrepancy: r.receiptsDisc,
      discrepancyPct: r.receipts ? Math.round((r.receiptsDisc / r.receipts) * 1000) / 10 : null,
      lots: r.lots,
      lotsRejected: r.lotsRejected,
      avgDelayDays: r.avgDelay === null ? null : Math.round(r.avgDelay * 10) / 10,
      debitValue: r.debit === null ? null : Math.round(r.debit * 100) / 100,
      avgResponseHours: r.avgResp === null ? null : Math.round(r.avgResp * 10) / 10,
      score: vendorScore(stats, s.weights),
    });
  }
  return out;
}

const EMPTY_PERF: VendorPerf = { receipts: 0, receiptsWithDiscrepancy: 0, discrepancyPct: null, lots: 0, lotsRejected: 0, avgDelayDays: null, debitValue: null, avgResponseHours: null, score: null };

// ---------------------------------------------------------------- list / detail / options

export async function listVendors(money: boolean): Promise<VendorRow[]> {
  const [all, merged] = await Promise.all([prisma.partyMaster.findMany({ where: { vendorCode: { not: null } }, orderBy: { vendorCode: 'asc' }, include: { aliases: { select: { alias: true } } } }), mergedVendorIds()]);
  // A vendor merged into another (fix 20) is not listed; its name is an old spelling of the kept vendor.
  const rows = all.filter((r) => !merged.has(r.id));
  const perf = await vendorPerformance();
  return rows.map((r) => {
    const p = perf.get(r.id) ?? EMPTY_PERF;
    return {
      id: r.id,
      vendorCode: r.vendorCode,
      name: r.name,
      vendorTypes: r.vendorTypes,
      vendorStatus: r.vendorStatus,
      gstNo: r.gstNo,
      state: r.state,
      mobile: r.mobile,
      whatsapp: r.whatsapp,
      emailQuality: r.emailQuality,
      itemsSupplied: r.itemsSupplied,
      aliases: r.aliases.map((a) => a.alias),
      gaps: vendorGaps(r),
      perf: money ? p : { ...p, debitValue: null },
    };
  });
}

export async function vendorOptions(types?: string[]): Promise<VendorOption[]> {
  const [all, merged] = await Promise.all([
    prisma.partyMaster.findMany({
      where: { vendorCode: { not: null }, ...(types?.length ? { vendorTypes: { hasSome: types } } : {}) },
      orderBy: { name: 'asc' },
      include: { aliases: { select: { alias: true } } },
    }),
    mergedVendorIds(),
  ]);
  const rows = all.filter((r) => !merged.has(r.id));
  const perf = await vendorPerformance(rows.map((r) => r.id));
  return rows.map((r) => ({ id: r.id, code: r.vendorCode, name: r.name, types: r.vendorTypes, status: r.vendorStatus, score: perf.get(r.id)?.score ?? null, aliases: r.aliases.map((a) => a.alias) }));
}

export async function getVendor(id: number, money: boolean): Promise<VendorDetail> {
  const r = await prisma.partyMaster.findUnique({
    where: { id },
    include: {
      aliases: { select: { alias: true } },
      rateContracts: { orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] },
      workers: { orderBy: [{ active: 'desc' }, { name: 'asc' }] },
      complianceDocs: { orderBy: [{ docType: 'asc' }, { validTo: 'desc' }] },
    },
  });
  if (!r || !r.vendorCode) throw new UserError('Vendor not found.');
  const [perf, s, notices] = await Promise.all([
    vendorPerformance([id]),
    getNotifySettings(),
    prisma.$queryRaw<{ id: number; noticeNo: string; createdAt: Date; status: string; decision: string | null; debitAmount: Prisma.Decimal | null; outcome: string | null; receiptNo: string; indentNo: string | null }[]>(sql`
      SELECT n.id, n.notice_no AS "noticeNo", n.created_at AS "createdAt", n.status, n.decision, n.debit_amount AS "debitAmount", n.outcome, r.receipt_no AS "receiptNo", ri.indent_no AS "indentNo"
      FROM vendor_notices n JOIN rm_receipts r ON r.id = n.receipt_id LEFT JOIN rm_indents ri ON ri.id = r.indent_id WHERE n.vendor_id = ${id} ORDER BY n.id DESC LIMIT 200`),
  ]);
  const p = perf.get(id) ?? EMPTY_PERF;
  return {
    id: r.id,
    vendorCode: r.vendorCode,
    name: r.name,
    vendorTypes: r.vendorTypes,
    vendorStatus: r.vendorStatus,
    gstNo: r.gstNo,
    panNo: r.panNo,
    state: r.state,
    address: r.address,
    factoryAddress: r.factoryAddress,
    contactPerson: r.contactPerson,
    mobile: r.mobile,
    whatsapp: r.whatsapp,
    emailPo: r.emailPo,
    emailQuality: r.emailQuality,
    itemsSupplied: r.itemsSupplied,
    paymentTerms: money ? r.paymentTerms : null,
    tolPlusMinMm: r.tolPlusMinMm,
    tolPlusMaxMm: r.tolPlusMaxMm,
    defaultTolMin: s.defaultTolPlusMinMm,
    defaultTolMax: s.defaultTolPlusMaxMm,
    vendorRemarks: r.vendorRemarks,
    partyTypes: r.partyTypes,
    source: r.source,
    aliases: r.aliases.map((a) => a.alias),
    gaps: vendorGaps(r),
    perf: money ? p : { ...p, debitValue: null },
    rateContracts: money
      ? r.rateContracts.map((c) => ({
          id: c.id,
          item: c.item,
          sectionKey: c.sectionKey,
          rate: c.rate.toNumber(),
          unit: c.unit,
          basis: c.basis,
          effectiveFrom: ymd(c.effectiveFrom)!,
          validTo: ymd(c.validTo),
          remarks: c.remarks,
          process: c.process,
          rateBasis: c.rateBasis,
          sizeFromMm: num(c.sizeFromMm),
          sizeToMm: num(c.sizeToMm),
        }))
      : [],
    billCycle: r.billCycle,
    agreedDeductions: r.agreedDeductions,
    workers: r.workers.map((w) => ({ id: w.id, name: w.name, processes: w.processes, machines: w.machines, active: w.active, remarks: w.remarks })),
    complianceDocs: r.complianceDocs.map((d) => ({
      id: d.id,
      docType: d.docType,
      docNo: d.docNo,
      validFrom: ymd(d.validFrom),
      validTo: ymd(d.validTo),
      fileName: d.fileName,
      hasFile: !!d.fileKey,
      remarks: d.remarks,
      status: complianceStatus(ymd(d.validTo), new Date().toISOString().slice(0, 10)),
    })),
    notices: notices.map((n) => ({ ...n, createdAt: n.createdAt.toISOString(), debitAmount: money ? num(n.debitAmount) : null })),
    money,
  };
}

// ---------------------------------------------------------------- edit (Admin)

const TEXT_FIELDS = ['name', 'gstNo', 'panNo', 'address', 'factoryAddress', 'state', 'contactPerson', 'mobile', 'whatsapp', 'emailPo', 'emailQuality', 'itemsSupplied', 'paymentTerms', 'vendorRemarks', 'billCycle', 'agreedDeductions'] as const;
const clip = (v: unknown, max = 500) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};
const emails = (v: unknown, label: string) => {
  const s = clip(v);
  if (!s) return null;
  const list = s.split(/[;,\s]+/).filter(Boolean);
  const bad = list.filter((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad.length) throw new UserError(`${label}: not an e-mail address: ${bad.join(', ')}`);
  return list.join(', ');
};

/** Next vendor code V-0001 … */
export async function nextVendorCode(db: Db) {
  const rows = await db.$queryRaw<{ n: number | null }[]>(sql`SELECT max(substring(vendor_code from 3)::int) AS n FROM party_master WHERE vendor_code ~ '^V-[0-9]+$'`);
  return `V-${String((rows[0]?.n ?? 0) + 1).padStart(4, '0')}`;
}

/** Create (id null) or update a vendor. Every changed field goes to edit_logs. */
export async function saveVendor(id: number | null, input: Record<string, unknown>, user: AuthUser) {
  const data: Record<string, unknown> = {};
  for (const k of TEXT_FIELDS) if (k in input) data[k] = clip(input[k]);
  if ('emailPo' in input) data.emailPo = emails(input.emailPo, 'E-mail for PO');
  if ('emailQuality' in input) data.emailQuality = emails(input.emailQuality, 'E-mail for quality issues');
  if ('gstNo' in input && data.gstNo) {
    const g = String(data.gstNo).toUpperCase().replace(/\s/g, '');
    if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(g)) throw new UserError('GSTIN must be 15 characters (e.g. 19ARJPS0782R1ZQ).');
    data.gstNo = g;
    if (!input.panNo) data.panNo = g.slice(2, 12);
  }
  if ('vendorTypes' in input) {
    const t = (Array.isArray(input.vendorTypes) ? input.vendorTypes : []).map(String).filter((x) => (VENDOR_TYPES as readonly string[]).includes(x));
    if (!t.length) throw new UserError('Choose at least one vendor type.');
    data.vendorTypes = [...new Set(t)];
  }
  if ('vendorStatus' in input) {
    if (!(VENDOR_STATUSES as readonly string[]).includes(String(input.vendorStatus))) throw new UserError('Status is Active or On hold.');
    data.vendorStatus = String(input.vendorStatus);
  }
  for (const k of ['tolPlusMinMm', 'tolPlusMaxMm'] as const) {
    if (!(k in input)) continue;
    const s = String(input[k] ?? '').trim();
    if (!s) data[k] = null;
    else {
      const n = Number(s);
      if (!Number.isInteger(n) || n < 0 || n > 500) throw new UserError('Tolerance is a whole number of mm from 0 to 500 (no negative tolerance).');
      data[k] = n;
    }
  }
  if (data.tolPlusMinMm !== undefined && data.tolPlusMaxMm !== undefined && data.tolPlusMinMm !== null && data.tolPlusMaxMm !== null && (data.tolPlusMinMm as number) > (data.tolPlusMaxMm as number)) {
    throw new UserError('Tolerance "from" cannot be above "to".');
  }
  return prisma.$transaction(async (tx) => {
    if (id === null) {
      const name = clip(input.name, 200);
      if (!name) throw new UserError('Legal name is required.');
      const key = partyKey(name);
      if (!key) throw new UserError('Legal name is not valid.');
      const existing = await tx.partyMaster.findUnique({ where: { partyKey: key }, select: { id: true, vendorCode: true, name: true } });
      if (existing?.vendorCode) throw new UserError(`${existing.name} is already vendor ${existing.vendorCode}.`);
      if (!data.vendorTypes) throw new UserError('Choose at least one vendor type.');
      const code = await nextVendorCode(tx);
      const rec = existing
        ? await tx.partyMaster.update({ where: { id: existing.id }, data: { ...data, vendorCode: code } as Prisma.PartyMasterUpdateInput })
        : await tx.partyMaster.create({ data: { ...data, name, partyKey: key, vendorCode: code, source: `Vendor master (${user.name})` } as Prisma.PartyMasterCreateInput });
      if (!(await tx.partyAlias.findUnique({ where: { alias: name } }))) await tx.partyAlias.create({ data: { partyId: rec.id, alias: name, sources: ['VENDOR_MASTER'] } });
      await tx.editLog.create({ data: { tableName: 'party_master', recordId: rec.id, fieldName: 'VENDOR (new)', oldValue: existing ? 'party without vendor code' : 'NONE (New Record)', newValue: JSON.stringify({ code, ...data }), ...auditUser(user) } });
      return { id: rec.id, vendorCode: code };
    }
    const before = await tx.partyMaster.findUnique({ where: { id } });
    if (!before) throw new UserError('Vendor not found.');
    await tx.partyMaster.update({ where: { id }, data: data as Prisma.PartyMasterUpdateInput });
    const b = before as unknown as Record<string, unknown>;
    const changed = Object.keys(data).filter((k) => JSON.stringify(b[k] ?? null) !== JSON.stringify(data[k] ?? null));
    for (const k of changed) await tx.editLog.create({ data: { tableName: 'party_master', recordId: id, fieldName: k, oldValue: b[k] === null || b[k] === undefined ? null : String(b[k]), newValue: data[k] === null ? null : String(data[k]), ...auditUser(user) } });
    if (data.name && data.name !== before.name && !(await tx.partyAlias.findUnique({ where: { alias: String(data.name) } }))) {
      await tx.partyAlias.create({ data: { partyId: id, alias: String(data.name), sources: ['VENDOR_MASTER'] } });
    }
    return { id, vendorCode: before.vendorCode };
  });
}

export async function addAlias(id: number, alias: unknown, user: AuthUser) {
  const a = clip(alias, 200);
  if (!a) throw new UserError('Give the old spelling.');
  const ex = await prisma.partyAlias.findUnique({ where: { alias: a }, include: { party: { select: { name: true } } } });
  if (ex) throw new UserError(`"${a}" is already an alias of ${ex.party.name}.`);
  const r = await prisma.partyAlias.create({ data: { partyId: id, alias: a, sources: ['MANUAL'] } });
  await prisma.editLog.create({ data: { tableName: 'party_aliases', recordId: r.id, fieldName: 'alias', oldValue: null, newValue: `${a} -> party ${id}`, ...auditUser(user) } });
  return { id: r.id };
}

export async function addRateContract(partyId: number, input: Record<string, unknown>, user: AuthUser) {
  const item = clip(input.item, 200);
  if (!item) throw new UserError('Item is required (e.g. Plates cut pieces).');
  const rate = Number(String(input.rate ?? '').replace(/,/g, ''));
  if (!Number.isFinite(rate) || rate <= 0) throw new UserError('Rate must be above 0.');
  const from = String(input.effectiveFrom ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new UserError('Effective from date is required.');
  const to = String(input.validTo ?? '');
  // Contractor lines (Puja 01-12-2026): process, unit basis and section-size band (largest dimension, mm).
  const process = clip(input.process, 40)?.toUpperCase() ?? null;
  const rateBasis = clip(input.rateBasis, 20)?.toUpperCase() ?? null;
  if (rateBasis && !(RATE_BASES as readonly string[]).includes(rateBasis)) throw new UserError(`Unit is one of ${RATE_BASES.join(', ')}.`);
  const band = (k: string) => {
    const s = String(input[k] ?? '').trim();
    if (!s) return null;
    const n = Number(s);
    if (!Number.isFinite(n) || n < 0) throw new UserError('Section-size band is a size in mm (0 or more).');
    return n;
  };
  const sizeFromMm = band('sizeFromMm');
  const sizeToMm = band('sizeToMm');
  if (sizeFromMm !== null && sizeToMm !== null && sizeFromMm > sizeToMm) throw new UserError('Size band "from" cannot be above "to".');
  const c = await prisma.vendorRateContract.create({
    data: {
      partyId,
      item,
      sectionKey: clip(input.sectionKey, 60)?.toUpperCase() ?? null,
      rate,
      unit: clip(input.unit, 20) ?? (rateBasis ? RATE_BASIS_UNIT[rateBasis as RateBasis] : 'Rs/kg'),
      basis: clip(input.basis, 200),
      process,
      rateBasis,
      sizeFromMm,
      sizeToMm,
      effectiveFrom: new Date(`${from}T00:00:00Z`),
      validTo: /^\d{4}-\d{2}-\d{2}$/.test(to) ? new Date(`${to}T00:00:00Z`) : null,
      remarks: clip(input.remarks, 500),
      createdByName: user.name,
    },
  });
  await prisma.editLog.create({ data: { tableName: 'vendor_rate_contracts', recordId: c.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ partyId, item, rate, from }), ...auditUser(user) } });
  return { id: c.id };
}

/** Rate contract in force on `date` for a vendor (+ section when given, else the general one). */
// ---------------------------------------------------------------- contractor workers + compliance (Puja 01-12-2026)

const list = (v: unknown) => (Array.isArray(v) ? v : String(v ?? '').split(/[,;]+/)).map((x) => String(x).trim().toUpperCase()).filter(Boolean).slice(0, 30);

export async function addWorker(partyId: number, input: Record<string, unknown>, user: AuthUser) {
  const name = clip(input.name, 120);
  if (!name) throw new UserError('Worker name is required.');
  const w = await prisma.contractorWorker.create({ data: { partyId, name, processes: list(input.processes), machines: list(input.machines), remarks: clip(input.remarks, 300), createdByName: user.name } });
  await prisma.editLog.create({ data: { tableName: 'contractor_workers', recordId: w.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ partyId, name, processes: w.processes, machines: w.machines }), ...auditUser(user) } });
  return { id: w.id };
}

/** Workers are never deleted: a worker who left is set inactive. */
export async function setWorkerActive(workerId: number, active: boolean, user: AuthUser) {
  const w = await prisma.contractorWorker.findUnique({ where: { id: workerId } });
  if (!w) throw new UserError('Worker not found.');
  await prisma.contractorWorker.update({ where: { id: workerId }, data: { active } });
  await prisma.editLog.create({ data: { tableName: 'contractor_workers', recordId: workerId, fieldName: 'active', oldValue: String(w.active), newValue: String(active), ...auditUser(user) } });
  return { id: workerId };
}

export async function addComplianceDoc(partyId: number, input: Record<string, unknown>, user: AuthUser) {
  const docType = String(input.docType ?? '').toUpperCase();
  if (!(COMPLIANCE_DOC_TYPES as readonly string[]).includes(docType)) throw new UserError('Choose the document type.');
  const date = (k: string, label: string) => {
    const s = String(input[k] ?? '').trim();
    if (!s) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new UserError(`${label} must be a date.`);
    return new Date(`${s}T00:00:00Z`);
  };
  const validFrom = date('validFrom', 'Valid from');
  const validTo = date('validTo', 'Valid to');
  if (docType !== 'WORK_ORDER' && docType !== 'OTHER' && !validTo) throw new UserError('Valid-to date is required (expiry is flagged).');
  if (validFrom && validTo && validFrom > validTo) throw new UserError('Valid from cannot be after valid to.');
  const fileKey = clip(input.fileKey, 300);
  if (fileKey && (!fileKey.startsWith(VENDOR_DOC_PREFIX) || fileKey.includes('..'))) throw new UserError('Upload the file again.');
  const d = await prisma.vendorComplianceDoc.create({
    data: { partyId, docType, docNo: clip(input.docNo, 100), validFrom, validTo, fileKey, fileName: fileKey ? clip(input.fileName, 200) : null, remarks: clip(input.remarks, 300), createdByName: user.name },
  });
  await prisma.editLog.create({ data: { tableName: 'vendor_compliance_docs', recordId: d.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ partyId, docType, docNo: d.docNo, validTo: ymd(validTo) }), ...auditUser(user) } });
  return { id: d.id };
}

/** Attach / replace the file of a compliance document (uploaded first to /api/vendor-docs/upload). The old file stays in S3. */
export async function attachComplianceFile(docId: number, fileKey: unknown, fileName: unknown, user: AuthUser) {
  const key = clip(fileKey, 300);
  if (!key || !key.startsWith(VENDOR_DOC_PREFIX) || key.includes('..')) throw new UserError('Upload the file first.');
  const d = await prisma.vendorComplianceDoc.findUnique({ where: { id: docId } });
  if (!d) throw new UserError('Document not found.');
  await prisma.vendorComplianceDoc.update({ where: { id: docId }, data: { fileKey: key, fileName: clip(fileName, 200) } });
  await prisma.editLog.create({ data: { tableName: 'vendor_compliance_docs', recordId: docId, fieldName: 'file_key', oldValue: d.fileKey ?? 'NONE', newValue: key, ...auditUser(user) } });
  return { id: docId };
}

/** Compliance documents expired or expiring (all fabrication contractors / job workers) – for flags. */
export async function complianceAlerts(asOf = new Date().toISOString().slice(0, 10)) {
  const docs = await prisma.vendorComplianceDoc.findMany({ where: { party: { vendorStatus: 'ACTIVE' } }, include: { party: { select: { id: true, name: true, vendorCode: true } } } });
  return docs
    .map((d) => ({ partyId: d.party.id, vendor: d.party.name, docType: d.docType, docNo: d.docNo, validTo: ymd(d.validTo), status: complianceStatus(ymd(d.validTo), asOf) }))
    .filter((d) => d.status === 'EXPIRED' || d.status === 'EXPIRING');
}

export async function rateContractOn(db: Db, partyId: number, date: string, sectionKey?: string | null) {
  const rows = await db.vendorRateContract.findMany({ where: { partyId, effectiveFrom: { lte: new Date(`${date}T00:00:00Z`) } }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] });
  const live = rows.filter((r) => !r.validTo || ymd(r.validTo)! >= date);
  return live.find((r) => sectionKey && r.sectionKey === sectionKey) ?? live.find((r) => !r.sectionKey) ?? null;
}

// ---------------------------------------------------------------- notices of an order (receipt screen)

export async function listOrderNotices(orderId: number, money: boolean): Promise<NoticeView[]> {
  const rows = await prisma.vendorNotice.findMany({ where: { orderId }, orderBy: { id: 'desc' }, include: { items: { orderBy: { id: 'asc' } }, messages: { orderBy: { id: 'asc' } } } });
  const [receipts, vendors] = await Promise.all([
    prisma.rmReceipt.findMany({ where: { id: { in: rows.map((r) => r.receiptId) } }, select: { id: true, receiptNo: true } }),
    prisma.partyMaster.findMany({ where: { id: { in: rows.map((r) => r.vendorId).filter((x): x is number => !!x) } }, select: { id: true, name: true } }),
  ]);
  const rno = new Map(receipts.map((r) => [r.id, r.receiptNo]));
  const vname = new Map(vendors.map((v) => [v.id, v.name]));
  return rows.map((n) => ({
    id: n.id,
    noticeNo: n.noticeNo,
    receiptId: n.receiptId,
    receiptNo: rno.get(n.receiptId) ?? '',
    vendorId: n.vendorId,
    vendorName: n.vendorId ? (vname.get(n.vendorId) ?? null) : null,
    status: n.status,
    decision: n.decision,
    debitAmount: money ? num(n.debitAmount) : null,
    ackAt: n.ackAt?.toISOString() ?? null,
    ackName: n.ackName,
    vendorResponse: n.vendorResponse,
    vendorReply: n.vendorReply,
    reminders: n.reminders,
    flaggedAt: n.flaggedAt?.toISOString() ?? null,
    outcome: n.outcome,
    outcomeRemarks: n.outcomeRemarks,
    outcomeByName: n.outcomeByName,
    debitNoteNo: n.debitNoteNo,
    hasDebitNote: !!n.debitNoteKey,
    createdAt: n.createdAt.toISOString(),
    ackPath: `/vendor-ack/${n.token}`,
    items: n.items.map((i) => ({
      id: i.id,
      checkCode: i.checkCode,
      label: CHECK_LABEL[i.checkCode as CheckCode] ?? i.checkCode,
      sectionLabel: i.sectionLabel,
      orderedLengthMm: i.orderedLengthMm,
      receivedLengthMm: i.receivedLengthMm,
      orderedQty: num(i.orderedQty),
      receivedQty: num(i.receivedQty),
      discrepancy: i.discrepancy,
      decision: i.decision,
      debitAmount: money ? num(i.debitAmount) : null,
    })),
    messages: n.messages.map((m) => ({ id: m.id, channel: m.channel, kind: m.kind, toAddr: m.toAddr, status: m.status, error: m.error, createdAt: m.createdAt.toISOString() })),
  }));
}
