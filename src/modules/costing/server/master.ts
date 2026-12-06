import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { sectionKey, toNum } from '@/lib/bom/parse';
import { parseLaneSubject } from '@/lib/freight/lanes';
import { FREIGHT_DEFAULT_FREQ_DAYS, RATE_KINDS, RATE_META, RATE_TYPES, RM_FAMILIES, STALE_RATE_DAYS, isFreightKind, normSubject, type RateKind, type RateRow } from '@/lib/costing/calc';
import { FAB_CAT_BY_CODE } from '@/lib/costing/fab';

// Costing Master (Administration). Admin only: every change is a new, dated row plus an audit entry.

export const PURCHASE_CATEGORIES = ['CHANNEL', 'ANGLE', 'FLAT', 'ROD', 'OTHER'] as const;

export interface PurchaseItemRow {
  id: number;
  sectionKey: string;
  label: string;
  category: string;
  active: boolean;
  sortOrder: number;
  kgPerM: number | null;
  inGtp: boolean;
}

export interface RateListRow extends RateRow {
  source: string | null;
  rateType: string | null;
  supplier: string | null;
  validTo: string | null;
  updateFreqDays: number | null;
  owner: string | null;
  /** Current row whose update is due (effective date + update frequency < today), or past valid-to. */
  overdue: boolean;
  createdByName: string | null;
  createdAt: string;
  /** In force today (latest effective <= today for its kind + subject). */
  current: boolean;
  /** Item 26: withdrawn version (kept for the costings that used it, never used again). */
  withdrawnAt: string | null;
  withdrawnReason: string | null;
}

const addDays = (ymdStr: string, days: number) => new Date(Date.parse(`${ymdStr}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

const today = () => new Date().toISOString().slice(0, 10);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export async function listPurchaseItems(): Promise<PurchaseItemRow[]> {
  const [items, sections] = await Promise.all([
    prisma.rmPurchaseItem.findMany({ orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }] }),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, approved: true } }),
  ]);
  const gtp = new Map(sections.map((s) => [s.sectionKey, s]));
  return items.map((i) => ({
    id: i.id,
    sectionKey: i.sectionKey,
    label: i.label,
    category: i.category,
    active: i.active,
    sortOrder: i.sortOrder,
    kgPerM: gtp.get(i.sectionKey)?.kgPerM.toNumber() ?? null,
    inGtp: gtp.has(i.sectionKey),
  }));
}

export async function upsertPurchaseItem(input: Record<string, unknown>, user: AuthUser) {
  const label = String(input.label ?? '').trim().slice(0, 100);
  const key = sectionKey(label);
  if (!key) throw new UserError('Section is required (e.g. ISMC 75x40).');
  const category = String(input.category ?? '').toUpperCase();
  if (!(PURCHASE_CATEGORIES as readonly string[]).includes(category)) throw new UserError('Choose a category.');
  const active = input.active !== false && input.active !== 'false';
  const sortOrder = Number.isInteger(Number(input.sortOrder)) ? Number(input.sortOrder) : 0;
  return prisma.$transaction(async (tx) => {
    const before = await tx.rmPurchaseItem.findUnique({ where: { sectionKey: key } });
    const row = await tx.rmPurchaseItem.upsert({
      where: { sectionKey: key },
      create: { sectionKey: key, label, category, active, sortOrder },
      update: { label, category, active, sortOrder },
    });
    await tx.editLog.create({
      data: {
        tableName: 'rm_purchase_items',
        recordId: row.id,
        fieldName: before ? 'ALL_FIELDS (updated)' : 'ALL_FIELDS',
        oldValue: before ? JSON.stringify(before) : 'NONE (New Record)',
        newValue: JSON.stringify({ sectionKey: key, label, category, active, sortOrder }),
        ...auditUser(user),
      },
    });
    return { id: row.id };
  });
}

export async function listRates(): Promise<RateListRow[]> {
  const rows = await prisma.costRate.findMany({ orderBy: [{ kind: 'asc' }, { subject: 'asc' }, { effectiveFrom: 'desc' }, { id: 'desc' }] });
  const zincAge = await zincMaxAgeDays();
  const t = today();
  const currentIds = new Set<number>();
  const seen = new Set<string>();
  for (const r of rows) {
    const k = `${r.kind}|${r.subject}`;
    if (seen.has(k) || ymd(r.effectiveFrom) > t || r.withdrawnAt) continue;
    seen.add(k);
    currentIds.add(r.id);
  }
  return rows.map((r) => {
    const eff = ymd(r.effectiveFrom);
    const validTo = r.validTo ? ymd(r.validTo) : null;
    const current = currentIds.has(r.id);
    // C2 (Puja 28-11): zinc and steel RM rates are due weekly – older than 7 days is overdue (red).
    // 30-11: freight rates (lanes, Rs/MT, Rs/trip) are due on their update frequency, 30 days when none is set.
    const freq =
      r.kind === 'ZINC_RATE'
        ? zincAge
        : r.updateFreqDays != null && r.updateFreqDays > 0
        ? r.updateFreqDays
        : r.kind === 'RM_RATE'
          ? STALE_RATE_DAYS
          : isFreightKind(r.kind)
            ? FREIGHT_DEFAULT_FREQ_DAYS
            : null;
    const overdue = current && ((freq !== null && addDays(eff, freq) < t) || (validTo !== null && validTo < t));
    return {
      id: r.id,
      kind: r.kind,
      subject: r.subject,
      value: r.value.toNumber(),
      unit: r.unit,
      effectiveFrom: eff,
      source: r.source,
      rateType: r.rateType,
      supplier: r.supplier,
      validTo,
      updateFreqDays: r.updateFreqDays,
      owner: r.owner,
      overdue,
      createdByName: r.createdByName,
      createdAt: r.createdAt.toISOString(),
      current,
      withdrawnAt: r.withdrawnAt ? r.withdrawnAt.toISOString() : null,
      withdrawnReason: r.withdrawnReason,
    };
  });
}

/** Item 26: zinc rate age limit (plan settings, 15 days). */
export async function zincMaxAgeDays(): Promise<number> {
  const ps = await prisma.planSettings.findUnique({ where: { id: 1 }, select: { zincRateMaxAgeDays: true } });
  return ps?.zincRateMaxAgeDays ?? 15;
}

/** All rates as plain rows for the calculator. */
export async function allRates(): Promise<RateRow[]> {
  // Withdrawn versions (item 26) are never used for a new costing.
  const rows = await prisma.costRate.findMany({ where: { withdrawnAt: null } });
  return rows.map((r) => ({ id: r.id, kind: r.kind, subject: r.subject, value: r.value.toNumber(), unit: r.unit, effectiveFrom: ymd(r.effectiveFrom), source: r.source, rateType: r.rateType, supplier: r.supplier, updateFreqDays: r.updateFreqDays, validTo: r.validTo ? ymd(r.validTo) : null }));
}

/** New version of a rate. Old versions are kept untouched. */
export async function addRate(input: Record<string, unknown>, user: AuthUser) {
  const kind = String(input.kind ?? '') as RateKind;
  if (!(RATE_KINDS as readonly string[]).includes(kind)) throw new UserError('Choose what the rate is for.');
  const meta = RATE_META[kind];
  let subject = meta.perSubject ? normSubject(String(input.subject ?? '')) : 'DEFAULT';
  // RM rates / wastage are keyed by the purchase item section key.
  // RM rate for a whole section family (CHANNEL / ANGLE / FLAT / ROD): used when the size has no row.
  const isFamily = kind === 'RM_RATE' && (RM_FAMILIES as readonly string[]).includes(subject);
  if ((kind === 'RM_RATE' || kind === 'WASTAGE_PCT' || kind === 'RM_SIZE_EXTRA') && subject !== 'DEFAULT' && !isFamily) subject = sectionKey(subject) ?? subject;
  if (kind === 'RM_SIZE_EXTRA' && subject === 'DEFAULT') throw new UserError('Give the section of the size extra, e.g. Flat 25x3.');
  if ((kind === 'RM_LOT_EXTRA' || kind === 'RM_LOT_SLAB_KG') && !['TRUCK_10MT', 'PART_5MT', 'SMALL_1MT', ...(kind === 'RM_LOT_EXTRA' ? ['LOOSE', 'SHORT_CUT_LINE'] : [])].includes(subject))
    throw new UserError(`Slab must be ${kind === 'RM_LOT_EXTRA' ? 'TRUCK_10MT, PART_5MT, SMALL_1MT, LOOSE or SHORT_CUT_LINE' : 'TRUCK_10MT, PART_5MT or SMALL_1MT'}.`);
  if (kind === 'RM_INDEX' && !['CHANNEL', 'ANGLE', 'FLAT', 'ROD'].includes(subject)) throw new UserError('Steel index is per family: CHANNEL, ANGLE, FLAT or ROD.');
  if (kind === 'RM_RATE' && !isFamily) {
    const item = await prisma.rmPurchaseItem.findUnique({ where: { sectionKey: subject } });
    if (!item) throw new UserError('RM rate must be for an item on the RM purchase list. Add the item first.');
  }
  if (kind === 'BOUGHT_OUT' && subject === 'DEFAULT') throw new UserError('Give the bought-out item name.');
  if (kind === 'FREIGHT_LANE') {
    subject = subject.replace(/\s*\|\s*/g, '|').replace(/\s*MT$/, '');
    if (!parseLaneSubject(subject)) throw new UserError('Freight lane subject is STATE|truck MT, e.g. BIHAR|10.');
  }
  let unit = String(input.unit ?? meta.units[0]);
  if (kind === 'FAB_RATE') {
    // Keyed by the job-work chart category; the unit (Rs/kg or Rs/pc) is the category's own.
    const cat = FAB_CAT_BY_CODE[subject];
    if (!cat) throw new UserError('Choose a fabrication category from the job-work chart.');
    unit = cat.unit;
  }
  if (!meta.units.includes(unit)) throw new UserError(`Unit must be ${meta.units.join(' or ')}.`);
  const value = toNum(input.value);
  if (value === null || value < 0 || value > 1e9) throw new UserError('Enter a value of 0 or more.');
  if (unit === '%' && value > 100) throw new UserError('A percentage cannot be over 100.');
  const eff = String(input.effectiveFrom ?? '').trim() || today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eff) || Number.isNaN(Date.parse(eff))) throw new UserError('Effective date must be a date.');
  const source = String(input.source ?? '').trim().slice(0, 300) || null;
  const rateTypeIn = String(input.rateType ?? '').trim().toUpperCase();
  if (rateTypeIn && !(RATE_TYPES as readonly string[]).includes(rateTypeIn)) throw new UserError(`Rate type must be one of ${RATE_TYPES.join(', ')}.`);
  const rateType = rateTypeIn || null;
  const supplier = String(input.supplier ?? '').trim().slice(0, 150) || null;
  const owner = String(input.owner ?? '').trim().slice(0, 100) || null;
  const validToIn = String(input.validTo ?? '').trim();
  if (validToIn && (!/^\d{4}-\d{2}-\d{2}$/.test(validToIn) || validToIn < eff)) throw new UserError('Valid-to must be a date on or after the effective date.');
  const freq = input.updateFreqDays === undefined || input.updateFreqDays === '' || input.updateFreqDays === null ? null : Number(input.updateFreqDays);
  if (freq !== null && !(Number.isInteger(freq) && freq > 0 && freq <= 3660)) throw new UserError('Update frequency must be a whole number of days.');

  return prisma.$transaction(async (tx) => {
    const prev = await tx.costRate.findFirst({ where: { kind, subject, effectiveFrom: { lte: new Date(`${eff}T00:00:00Z`) } }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] });
    const row = await tx.costRate.create({
      data: {
        kind,
        subject,
        value,
        unit,
        effectiveFrom: new Date(`${eff}T00:00:00Z`),
        source,
        rateType,
        supplier,
        owner,
        validTo: validToIn ? new Date(`${validToIn}T00:00:00Z`) : null,
        updateFreqDays: freq,
        createdById: user.id,
        createdByName: user.name,
      },
    });
    await tx.editLog.create({
      data: {
        tableName: 'cost_rates',
        recordId: row.id,
        fieldName: `${kind} ${subject}`,
        oldValue: prev ? `${prev.value.toString()} ${prev.unit} from ${ymd(prev.effectiveFrom)}` : 'NONE (New Record)',
        newValue: `${value} ${unit} from ${eff}${rateType ? ` [${rateType}]` : ''}${supplier ? ` ${supplier}` : ''}${source ? ` (${source})` : ''}`,
        ...auditUser(user),
      },
    });
    return { id: row.id };
  });
}

/**
 * Item 26: withdraw a version that was wrong / replaced (e.g. the LME-based zinc estimate replaced by the
 * actual purchase rate). It stays in the table (old costings show it) but is never used again. Logged.
 */
export async function withdrawRate(id: number, reason: string, user: { id: number | null; name: string }) {
  const why = reason.trim().slice(0, 300);
  if (!why) throw new UserError('Give the reason for withdrawing the rate.');
  return prisma.$transaction(async (tx) => {
    const row = await tx.costRate.findUnique({ where: { id } });
    if (!row) throw new UserError('Rate not found.');
    if (row.withdrawnAt) return { id, already: true };
    await tx.costRate.update({ where: { id }, data: { withdrawnAt: new Date(), withdrawnReason: why, withdrawnByName: user.name } });
    await tx.editLog.create({
      data: { tableName: 'cost_rates', recordId: id, fieldName: 'withdrawn', oldValue: `${row.kind} ${row.subject} ${row.value.toString()} ${row.unit} from ${ymd(row.effectiveFrom)}`, newValue: `WITHDRAWN: ${why}`, userId: user.id, userName: user.name },
    });
    return { id, already: false };
  });
}

/**
 * Remove a rate version only if no saved costing used it (otherwise an old quotation could no
 * longer show its rates). Entered-by-mistake rows are the use case.
 */
export async function deleteRate(id: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const row = await tx.costRate.findUnique({ where: { id } });
    if (!row) throw new UserError('Rate not found.');
    const [{ n }] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM item_costings WHERE detail->'ratesUsed' @> ${JSON.stringify([{ id }])}::jsonb`;
    if (n > 0) throw new UserError(`This rate was used by ${n} saved costing(s); add a new version instead of deleting it.`);
    await tx.costRate.delete({ where: { id } });
    await tx.editLog.create({ data: { tableName: 'cost_rates', recordId: id, fieldName: 'DELETED', oldValue: JSON.stringify(row), newValue: null, ...auditUser(user) } });
    return { id };
  });
}
