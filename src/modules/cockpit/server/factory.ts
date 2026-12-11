import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { dayReport } from '@/modules/production/server/dailyPlan';
import type { FactoryMachine, FactoryToday } from '../types';
// Rule 225: inspection-backfill lots (OUT and IN on the same assumed date) never count in the turnaround.
import { backfillNoSql } from '@/lib/inspection/inspectionBackfill';

const sql = Prisma.sql;

/**
 * Actual average daily output (kg/day) over the last `windowDays`: cutting entries (old production
 * entries x the mark's BOM unit weight, plus card entries x the card line unit weight) divided by the
 * number of days with any cutting entry. null when there are no entries.
 */
export async function avgDailyOutputKg(windowDays: number): Promise<number | null> {
  const [r] = await prisma.$queryRaw<{ kg: number | null; days: number }[]>(sql`
    WITH x AS (
      SELECT pe.entry_date AS day, pe.pieces * (
        SELECT sum(p.total_wt_kg) / nullif(sum(p.total_qty), 0) FROM bom_pieces p
        WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = pe.order_id) AND upper(p.mark_no) = upper(pe.mark_no)) AS kg
      FROM production_entries pe
      WHERE pe.operation IN ('CROPPING', 'SHEARING') AND pe.entry_date >= CURRENT_DATE - ${windowDays}::int
      UNION ALL
      SELECT (e.entered_at AT TIME ZONE 'Asia/Kolkata')::date, e.qty_made * l.unit_wt_kg
      FROM production_entry e JOIN production_card_line l ON l.card_line_id = e.card_line_id
      WHERE e.operation IN ('CROPPING', 'SHEARING', 'CUTTING') AND e.entered_at >= CURRENT_DATE - ${windowDays}::int
    )
    SELECT sum(kg)::float AS kg, count(DISTINCT day)::int AS days FROM x WHERE kg IS NOT NULL`);
  if (!r || !r.days || !r.kg) return null;
  return Math.round(r.kg / r.days);
}

/** Average galvanising turnaround (days) of past lots: first OUT to first IN per order. null = no lots yet. */
export async function avgGalvTurnaroundDays(): Promise<number | null> {
  const [r] = await prisma.$queryRaw<{ days: number | null }[]>(sql`
    SELECT avg(t.days)::float AS days FROM (
      SELECT min(c.challan_date) FILTER (WHERE c.direction = 'IN') - min(c.challan_date) FILTER (WHERE c.direction = 'OUT') AS days
      FROM galv_challans c WHERE NOT (${Prisma.raw(backfillNoSql('c.challan_no'))}) GROUP BY c.order_id
    ) t WHERE t.days IS NOT NULL AND t.days >= 0`);
  return r?.days == null ? null : Math.round(r.days * 10) / 10;
}

/** Factory today: planned vs made per machine (released daily plan + production entries) and the bottleneck. */
export async function factoryToday(today: string, windowDays: number, defaultDailyKg: number): Promise<FactoryToday> {
  const [rep, avg] = await Promise.all([dayReport(today), avgDailyOutputKg(windowDays).catch(() => null)]);
  const machines: FactoryMachine[] = rep.machines.map((m) => ({
    machineCode: m.machineCode,
    operation: m.operation,
    plannedPcs: m.plannedPcs,
    madePcs: m.madePcs,
    plannedKg: m.plannedKg,
    madeKg: m.madeKg,
    pct: m.plannedPcs ? Math.round((m.madePcs / m.plannedPcs) * 100) : null,
  }));
  // Bottleneck: the planned machine furthest behind (largest balance pieces, then lowest %).
  const behind = machines.filter((m) => m.plannedPcs > m.madePcs).sort((a, b) => b.plannedPcs - b.madePcs - (a.plannedPcs - a.madePcs) || (a.pct ?? 0) - (b.pct ?? 0));
  const b = behind[0];
  return {
    date: today,
    machines,
    bottleneck: b ? `${b.machineCode} (${b.operation.toLowerCase()}): ${b.madePcs} of ${b.plannedPcs} pcs` : null,
    avgDailyKg: avg,
    avgSource: avg ? `average of cutting entries, last ${windowDays} days` : `no cutting entries in the last ${windowDays} days – default ${defaultDailyKg} kg/day used`,
  };
}
