import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { isAdminRole } from '@/lib/auth/session';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { normalizeDocketNo } from '@/lib/dockets';
import type { RateUsed } from '@/lib/costing/calc';
import { rateAgeGate, rateAgeLimits, rateAgeReport, type RateAgeReport } from '@/lib/costing/rateAge';
import { allRates } from './master';

// Costing-page rate banner (Puja 06-12-2026): the rates the docket's APPLIED costings used, their age today, and the
// offer PDF gate (a used rate older than RATE_AGE_DAYS RED_DAYS blocks it unless an Admin overrides with a reason).

const today = () => new Date().toISOString().slice(0, 10);

export interface DocketRateAge {
  report: RateAgeReport;
  gate: { ok: boolean; reason: string | null; overridden: boolean };
  override: { reason: string; by: string | null; at: string } | null;
}

async function latestOverride(docketId: number): Promise<{ rateIds: number[]; reason: string; by: string | null; at: string } | null> {
  const rows = await prisma.$queryRaw<{ rate_ids: number[]; reason: string; created_by_name: string | null; created_at: Date }[]>`
    SELECT rate_ids, reason, created_by_name, created_at FROM offer_rate_overrides WHERE docket_id = ${docketId} ORDER BY id DESC LIMIT 1`.catch(() => []);
  const r = rows[0];
  return r ? { rateIds: (r.rate_ids ?? []).map(Number), reason: r.reason, by: r.created_by_name, at: r.created_at.toISOString() } : null;
}

/** Rates used by the applied costings of the docket's items (one row per cost_rates id). */
export async function docketUsedRates(docketId: number): Promise<RateUsed[]> {
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId }, select: { docketNoQtnNo: true } });
  if (!docket?.docketNoQtnNo) return [];
  const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: { equals: normalizeDocketNo(docket.docketNoQtnNo), mode: 'insensitive' } }, select: { id: true } });
  if (!items.length) return [];
  const costings = await prisma.itemCosting.findMany({ where: { itemId: { in: items.map((i) => i.id) }, applied: true }, select: { detail: true } });
  const out = new Map<number, RateUsed>();
  for (const c of costings) for (const r of ((c.detail as { ratesUsed?: RateUsed[] } | null)?.ratesUsed ?? [])) if (r && typeof r.id === 'number') out.set(r.id, r);
  return [...out.values()];
}

export async function docketRateAge(docketId: number): Promise<DocketRateAge> {
  const [used, rates, ov] = await Promise.all([docketUsedRates(docketId), allRates(), latestOverride(docketId)]);
  const t = today();
  const report = rateAgeReport(used, t, rateAgeLimits(rates, t));
  const gate = rateAgeGate(report, ov);
  return { report, gate, override: ov && gate.overridden ? { reason: ov.reason, by: ov.by, at: ov.at } : null };
}

/** Offer gate for the PDF route / auto-send: the reason when blocked, else null. Never throws. */
export async function docketRateGateBlocker(docketId: number): Promise<string | null> {
  try {
    const r = await docketRateAge(docketId);
    return r.gate.ok ? null : `Rates too old: ${r.gate.reason}`;
  } catch (e) {
    console.error('[rateAge] gate', e);
    return null;
  }
}

/** Admin override of the old-rate block (reason required): covers the red rates of this moment. Logged. */
export async function overrideDocketRateAge(docketId: number, reason: string, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can override the old-rate block.');
  const why = reason.trim().slice(0, 500);
  if (!why) throw new UserError('Give the reason for the override.');
  const { report } = await docketRateAge(docketId);
  if (!report.redIds.length) throw new UserError(`No rate of this costing is older than ${report.limits.redDays} days – nothing to override.`);
  const ok = await prisma.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('offer_rate_overrides')::text AS t`.catch(() => [{ t: null }]);
  if (!ok[0]?.t) throw new UserError('The override table is not set up yet – apply the pending migration on Admin → Maintenance first.');
  const ids = report.redIds;
  const rows = await prisma.$queryRaw<{ id: number }[]>`
    INSERT INTO offer_rate_overrides (docket_id, rate_ids, reason, created_by_name) VALUES (${docketId}, ${ids}::int[], ${why}, ${user.name}) RETURNING id`;
  await prisma.editLog.create({
    data: {
      tableName: 'offer_rate_overrides',
      recordId: rows[0].id,
      fieldName: 'OLD_RATE_OVERRIDE',
      oldValue: `docket #${docketId}: offer blocked – ${report.redCount} rate(s) older than ${report.limits.redDays} days`,
      newValue: `Override: ${why} (rates ${ids.join(', ')})`,
      ...auditUser(user),
    },
  });
  return { id: rows[0].id };
}
