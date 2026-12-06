import 'server-only';
import { pickRate } from '@/lib/costing/calc';
import { vaFloorSummary, type VaFloors, type VaFloorSummary } from '@/lib/costing/vaFloor';
import { allRates } from '@/modules/costing/server/master';
import { listPoProfit } from './poProgress';

const today = () => new Date().toISOString().slice(0, 10);

/** VA floors as on today from the Costing Master (MIN_VA_PCT per kg / MT, VA_FLOOR_PCT per set / no. / m). */
export async function vaFloors(date = today()): Promise<VaFloors> {
  const rates = await allRates();
  return {
    weight: pickRate(rates, 'MIN_VA_PCT', null, date)?.value ?? null,
    perSet: pickRate(rates, 'VA_FLOOR_PCT', null, date)?.value ?? null,
  };
}

/** "VA vs floor" list (/control-tower/va-floor): every open order with its VA % and floor. */
export async function vaFloorReport(): Promise<VaFloorSummary & { rows: Awaited<ReturnType<typeof listPoProfit>> }> {
  const [rows, floors] = await Promise.all([listPoProfit(), vaFloors()]);
  return { ...vaFloorSummary(rows, floors), rows };
}
