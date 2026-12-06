import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { pickRate } from '@/lib/costing/calc';
import { RECEIPT_WT_FALLBACK_PCT, receiptWtCheck } from '@/lib/stores/inward';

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

/** kg/m per section key (section master). */
export async function kgPerMOf(keys: string[]): Promise<Map<string, number>> {
  const u = [...new Set(keys.filter(Boolean))];
  if (!u.length) return new Map();
  const rows = await prisma.sectionMaster.findMany({ where: { sectionKey: { in: u } }, select: { sectionKey: true, kgPerM: true } });
  return new Map(rows.map((r) => [r.sectionKey, Number(r.kgPerM)]));
}

/** Refuses typed lot weights outside the gross limit (one message per bad lot). */
export async function assertPlausibleWeights(lots: { label: string; sectionKey: string; lengthMm: number; nos: number; wtKg: number | null | undefined }[]): Promise<void> {
  const typed = lots.filter((l) => l.wtKg !== null && l.wtKg !== undefined && l.wtKg > 0);
  if (!typed.length) return;
  const [limit, kgm] = await Promise.all([receiptWtLimitPct(), kgPerMOf(typed.map((l) => l.sectionKey))]);
  const bad = typed.map((l) => receiptWtCheck({ actualKg: l.wtKg, lengthMm: l.lengthMm, nos: l.nos, kgPerM: kgm.get(l.sectionKey) ?? null, limitPct: limit, label: l.label })).filter((v) => !v.ok);
  if (bad.length) throw new UserError(bad.map((v) => v.message).join(' '));
}
