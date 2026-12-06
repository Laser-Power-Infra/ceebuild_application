import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { pickRate } from '@/lib/costing/calc';
import { RECEIPT_WT_FALLBACK_PCT, receiptWtCheck } from '@/lib/stores/inward';
import { currentKeyKgm } from '@/lib/bom/sectionRekey';

// Receipt weight check (Fix 16, Puja 06-12-2026): a typed (weighed) lot weight further from the standard weight
// (length × nos × section master kg/m) than Costing Master BOM_CHECK RECEIPT_WT_PCT is refused at entry, so a figure
// typed in MT, a truck total typed on every row, or a per-piece weight never becomes the lot's kg.

const ymdIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** Gross limit (±%) of a typed receipt weight vs standard: Costing Master BOM_CHECK RECEIPT_WT_PCT, else the fallback. */
export async function receiptWtLimitPct(date = ymdIst()): Promise<number> {
  const { allRates } = await import('@/modules/costing/server/master');
  const rates = await allRates().catch(() => []);
  const v = pickRate(rates, 'BOM_CHECK', 'RECEIPT_WT_PCT', date, false)?.value;
  return v !== undefined && v > 0 ? v : RECEIPT_WT_FALLBACK_PCT;
}

/**
 * kg/m per section key (section master). A key stored before the 28-11 key rules ("FT75X40", "L75X75X6") or an old
 * spelling in the master still finds its kg/m through the current key function (Puja 06-12-2026, point 2 / 5), so a
 * weight typed in MT is never let through for want of a standard.
 */
export async function kgPerMOf(keys: string[]): Promise<Map<string, number>> {
  const u = [...new Set(keys.filter(Boolean))];
  if (!u.length) return new Map();
  const rows = await prisma.sectionMaster.findMany({ where: { sectionKey: { in: u } }, select: { sectionKey: true, kgPerM: true } });
  const out = new Map(rows.map((r) => [r.sectionKey, Number(r.kgPerM)]));
  if (u.every((k) => out.has(k))) return out;
  const all = await prisma.sectionMaster.findMany({ select: { sectionKey: true, sectionType: true, kgPerM: true } });
  const fb = currentKeyKgm(all.map((r) => ({ sectionKey: r.sectionKey, sectionType: r.sectionType, kgPerM: Number(r.kgPerM) })));
  for (const k of u) if (!out.has(k)) { const v = fb(k); if (v !== null) out.set(k, v); }
  return out;
}

/** Refuses typed lot weights outside the gross limit (one message per bad lot). */
export async function assertPlausibleWeights(lots: { label: string; sectionKey: string; lengthMm: number; nos: number; wtKg: number | null | undefined }[]): Promise<void> {
  const typed = lots.filter((l) => l.wtKg !== null && l.wtKg !== undefined && l.wtKg > 0);
  if (!typed.length) return;
  const [limit, kgm] = await Promise.all([receiptWtLimitPct(), kgPerMOf(typed.map((l) => l.sectionKey))]);
  const bad = typed.map((l) => receiptWtCheck({ actualKg: l.wtKg, lengthMm: l.lengthMm, nos: l.nos, kgPerM: kgm.get(l.sectionKey) ?? null, limitPct: limit, label: l.label })).filter((v) => !v.ok);
  if (bad.length) throw new UserError(bad.map((v) => v.message).join(' '));
}

// ---------------------------------------------------------------- lot kg = standard kg; weighbridge kg kept apart
// Puja 06-12-2026 ("902 bars show only ~1.95 MT"; CLAUDE.md "Weights are standard, never typed"): the lot's kg
// (rm_receipt_lots.wt_kg) is always the standard kg = measured length × nos × section master kg/m. A typed weighbridge
// figure goes to rm_receipt_lots.weighed_kg (migration 20261211170000) as information, shown with its difference.

let weighedCol: boolean | null = null;
/** weighed_kg column present (migration 20261211170000 applied)? Checked once per process (true is cached). */
export async function hasWeighedKgColumn(): Promise<boolean> {
  if (weighedCol) return true;
  const r = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'rm_receipt_lots' AND column_name = 'weighed_kg'`.catch(() => [{ n: 0 }]);
  weighedCol = (r[0]?.n ?? 0) > 0;
  return weighedCol;
}

type Db = { $executeRaw: typeof prisma.$executeRaw };
/** Stores the typed weighbridge kg of lots (no-op before the migration). Call only after hasWeighedKgColumn(). */
export async function saveWeighedKg(db: Db, rows: { lotId: number; kg: number | null }[]): Promise<void> {
  for (const r of rows) await db.$executeRaw`UPDATE rm_receipt_lots SET weighed_kg = ${r.kg} WHERE id = ${r.lotId}`;
}

/** Weighbridge kg per lot id (empty before the migration). */
export async function weighedKgOf(lotIds: number[]): Promise<Map<number, number>> {
  if (!lotIds.length || !(await hasWeighedKgColumn())) return new Map();
  const rows = await prisma.$queryRaw<{ id: number; kg: number | null }[]>`SELECT id, weighed_kg::float AS kg FROM rm_receipt_lots WHERE id = ANY(${lotIds}::int[]) AND weighed_kg IS NOT NULL`.catch(() => []);
  return new Map(rows.filter((r) => r.kg !== null).map((r) => [r.id, r.kg as number]));
}

/** Supplier length step (exec_settings RM_SUPPLY_STEP_MM, default 100 mm). */
export async function supplyStepMm(): Promise<number> {
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const { numSetting } = await import('@/lib/orderExec/settings');
  return numSetting(await execSettings(), 'RM_SUPPLY_STEP_MM');
}
