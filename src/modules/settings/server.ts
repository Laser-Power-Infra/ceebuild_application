import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import type { PlanSettingsValues } from './types';
import { applyDueVersions, recordMasterChanges } from '@/modules/masterVersions/server';

export type { PlanSettingsValues } from './types';

const DEFAULTS: PlanSettingsValues = {
  stdBarMm: 6000,
  maxCustomMm: 6000,
  endAllowanceMm: 0,
  kerfMm: 3,
  tolPlusMm: 20,
  bufferPct: 0,
  replanScrapLimitPct: 2,
  minOffcutMm: 300,
  customMinBars: 5,
  customMinMetres: 0,
  nestPlusMm: 20,
  stockMinYieldPct: 0, // Puja 25-12-2026: no minimum yield – an offcut that fits is always used (it is at scrap value)
  bomDueDays: 7,
  galvAlertDays: 7,
  diAlertDays: 7,
  paymentTermsDays: 30,
  workDaysPerWeek: 6,
  leadTimeDays: 45,
  zincRateMaxAgeDays: 15,
  supplierStepMm: 10,
  supplierMaxBarMm: 7000,
  rmRouteSupplier: 'Aanchal',
  rmLocalPurchaser: 'Avirup',
  rmBlockedSuppliers: 'Sanjay Steel',
  rmSplitMinKg: 2000,
  rmSmallLotPurchaser: 'Pandeyji',
  confirmed: false,
  updatedByName: null,
  updatedAt: null,
};

/** Plant planning defaults (single row id = 1; created by the migration, re-created if missing). */
export async function getPlanSettings(): Promise<PlanSettingsValues> {
  await applyDueVersions(); // Rev 2 §6: future-dated values whose date has come
  const row = await prisma.planSettings.findUnique({ where: { id: 1 } });
  if (!row) return DEFAULTS;
  const nest = await readNestSettings();
  return {
    ...nest,
    stdBarMm: row.stdBarMm,
    maxCustomMm: row.maxCustomMm,
    endAllowanceMm: row.endAllowanceMm,
    kerfMm: row.kerfMm,
    tolPlusMm: row.tolPlusMm,
    bufferPct: row.bufferPct.toNumber(),
    replanScrapLimitPct: row.replanScrapLimitPct.toNumber(),
    minOffcutMm: row.minOffcutMm,
    customMinBars: row.customMinBars,
    customMinMetres: row.customMinMetres,
    bomDueDays: row.bomDueDays,
    galvAlertDays: row.galvAlertDays,
    diAlertDays: row.diAlertDays,
    paymentTermsDays: row.paymentTermsDays,
    workDaysPerWeek: row.workDaysPerWeek,
    leadTimeDays: row.leadTimeDays,
    zincRateMaxAgeDays: row.zincRateMaxAgeDays,
    supplierStepMm: row.supplierStepMm,
    supplierMaxBarMm: row.supplierMaxBarMm,
    rmRouteSupplier: row.rmRouteSupplier,
    rmLocalPurchaser: row.rmLocalPurchaser,
    rmBlockedSuppliers: row.rmBlockedSuppliers,
    rmSplitMinKg: row.rmSplitMinKg,
    rmSmallLotPurchaser: row.rmSmallLotPurchaser,
    confirmed: row.confirmed,
    updatedByName: row.updatedByName,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Puja 09-12-2026 nesting settings (migration 20261214190000_nest_plus_stock_yield, raw SQL so the app
 * runs before it is applied): the defaults (20 mm, 60 %) while the columns are missing / empty.
 */
async function readNestSettings(): Promise<Pick<PlanSettingsValues, 'nestPlusMm' | 'stockMinYieldPct'>> {
  const has = await prisma
    .$queryRawUnsafe<{ c: string }[]>(`SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'plan_settings' AND column_name IN ('nest_supply_plus_mm', 'stock_min_yield_pct')`)
    .catch(() => []);
  if (has.length < 2) return { nestPlusMm: DEFAULTS.nestPlusMm, stockMinYieldPct: DEFAULTS.stockMinYieldPct };
  const r = await prisma.$queryRawUnsafe<{ p: number | null; y: unknown }[]>(`SELECT nest_supply_plus_mm AS p, stock_min_yield_pct AS y FROM plan_settings WHERE id = 1`).catch(() => []);
  const p = r[0]?.p;
  const y = r[0]?.y;
  return {
    nestPlusMm: p === null || p === undefined ? DEFAULTS.nestPlusMm : Number(p),
    stockMinYieldPct: y === null || y === undefined ? DEFAULTS.stockMinYieldPct : Number(String(y)),
  };
}

const INT_FIELDS: { key: keyof PlanSettingsValues; label: string; min: number; max: number }[] = [
  { key: 'stdBarMm', label: 'Standard bar length', min: 1000, max: 20000 },
  { key: 'maxCustomMm', label: 'Max custom length', min: 1000, max: 20000 },
  { key: 'endAllowanceMm', label: 'End allowance', min: 0, max: 500 },
  { key: 'kerfMm', label: 'Kerf per cut', min: 0, max: 20 },
  { key: 'tolPlusMm', label: 'Plus tolerance', min: 0, max: 200 },
  { key: 'minOffcutMm', label: 'Minimum usable offcut', min: 0, max: 6000 },
  { key: 'customMinBars', label: 'Min bars for a custom length', min: 1, max: 10000 },
  { key: 'customMinMetres', label: 'Custom length from (metres per piece length)', min: 0, max: 100000 },
  { key: 'bomDueDays', label: 'BOM due (days after PO)', min: 1, max: 365 },
  { key: 'galvAlertDays', label: 'Galvanising alert (days)', min: 1, max: 365 },
  { key: 'diAlertDays', label: 'DI alert (days after MC)', min: 1, max: 365 },
  { key: 'paymentTermsDays', label: 'Payment terms (days)', min: 0, max: 365 },
  { key: 'workDaysPerWeek', label: 'Working days per week', min: 1, max: 7 },
  { key: 'leadTimeDays', label: 'Standard lead time (days)', min: 1, max: 365 },
  { key: 'zincRateMaxAgeDays', label: 'Zinc rate age limit (days)', min: 1, max: 365 },
  { key: 'supplierStepMm', label: 'Supplier length step (mm)', min: 0, max: 1000 },
  { key: 'supplierMaxBarMm', label: 'Max bar length (mm)', min: 0, max: 20000 },
  { key: 'rmSplitMinKg', label: 'Purchase split (kg per section)', min: 0, max: 1000000 },
];

const TEXT_FIELDS = ['rmRouteSupplier', 'rmLocalPurchaser', 'rmBlockedSuppliers', 'rmSmallLotPurchaser'] as const;

/** Admin-only update; every changed value goes to the audit log. */
export async function updatePlanSettings(input: Record<string, unknown>, user: AuthUser): Promise<PlanSettingsValues> {
  const data: Record<string, number | boolean | string> = {};
  for (const f of INT_FIELDS) {
    if (!(f.key in input)) continue;
    const n = Number(input[f.key]);
    if (!Number.isInteger(n) || n < f.min || n > f.max) throw new UserError(`${f.label} must be a whole number from ${f.min} to ${f.max}.`);
    data[f.key] = n;
  }
  if ('bufferPct' in input) {
    const n = Number(input.bufferPct);
    if (!Number.isFinite(n) || n < 0 || n > 50) throw new UserError('Buffer % must be between 0 and 50.');
    data.bufferPct = Math.round(n * 100) / 100;
  }
  if ('replanScrapLimitPct' in input) {
    const n = Number(input.replanScrapLimitPct);
    if (!Number.isFinite(n) || n < 0 || n > 20) throw new UserError('Re-plan scrap limit % must be between 0 and 20.');
    data.replanScrapLimitPct = Math.round(n * 100) / 100;
  }
  for (const k of TEXT_FIELDS) {
    if (!(k in input)) continue;
    data[k] = String(input[k] ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  }
  if ('confirmed' in input) data.confirmed = input.confirmed === true;
  const merged = { ...(await getPlanSettings()), ...data };
  if (merged.maxCustomMm < merged.stdBarMm) throw new UserError('Max custom length cannot be below the standard bar length.');

  const before = await getPlanSettings();
  // Puja 09-12-2026 nesting settings: own columns (raw SQL), changed only when the value differs.
  const nest: { col: string; key: 'nestPlusMm' | 'stockMinYieldPct'; v: number }[] = [];
  if ('nestPlusMm' in input) {
    const n = Number(input.nestPlusMm);
    if (!Number.isInteger(n) || n < 0 || n > 100) throw new UserError('Plus allowance used for nesting must be a whole number from 0 to 100 mm.');
    if (n !== before.nestPlusMm) nest.push({ col: 'nest_supply_plus_mm', key: 'nestPlusMm', v: n });
  }
  if ('stockMinYieldPct' in input) {
    const n = Number(input.stockMinYieldPct);
    if (!Number.isFinite(n) || n < 0 || n > 100) throw new UserError('Store stock minimum yield % must be between 0 and 100.');
    const v = Math.round(n * 100) / 100;
    if (v !== before.stockMinYieldPct) nest.push({ col: 'stock_min_yield_pct', key: 'stockMinYieldPct', v });
  }
  if (nest.length) {
    const cols = await prisma
      .$queryRawUnsafe<{ c: string }[]>(`SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'plan_settings' AND column_name IN ('nest_supply_plus_mm', 'stock_min_yield_pct')`)
      .catch(() => []);
    if (cols.length < 2) throw new UserError('Nesting settings cannot be saved yet: apply migration 20261214190000_nest_plus_stock_yield (set up by the app on its next start). The defaults (20 mm, 60 %) are used meanwhile.');
  }
  await prisma.$transaction(async (tx) => {
    await tx.planSettings.upsert({
      where: { id: 1 },
      create: { id: 1, ...data, updatedByName: user.name },
      update: { ...data, updatedByName: user.name },
    });
    await recordMasterChanges(tx, 'plan_settings', '1', before as unknown as Record<string, unknown>, data, user);
    const changes = Object.keys(data).filter((k) => String(before[k as keyof PlanSettingsValues]) !== String(data[k]));
    if (changes.length) {
      await tx.editLog.createMany({
        data: changes.map((k) => ({
          tableName: 'plan_settings',
          recordId: 1,
          fieldName: k,
          oldValue: String(before[k as keyof PlanSettingsValues]),
          newValue: String(data[k]),
          ...auditUser(user),
        })),
      });
    }
    for (const n of nest) {
      // Column names are from the fixed list above, never from input.
      await tx.$executeRawUnsafe(`UPDATE plan_settings SET ${n.col} = $1 WHERE id = 1`, n.v);
      await tx.editLog.create({ data: { tableName: 'plan_settings', recordId: 1, fieldName: n.col, oldValue: String(before[n.key]), newValue: String(n.v), ...auditUser(user) } });
    }
  });
  return getPlanSettings();
}
