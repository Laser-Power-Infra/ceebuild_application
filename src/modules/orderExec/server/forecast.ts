import 'server-only';
import { getPlanSettings } from '@/modules/settings/server';
import { forecastSettings, getCockpitSettings } from '@/modules/cockpit/server/settings';
import { avgDailyOutputKg, avgGalvTurnaroundDays } from '@/modules/cockpit/server/factory';
import { deliveriesAtRisk } from '@/modules/cockpit/server/deliveries';
import { istToday } from './common';

export interface OrderForecast {
  due: string | null;
  forecast: string;
  slipDays: number | null;
  status: string;
  stage: string | null;
  steps: { stage: string; days: number; end: string; note: string }[];
}

/** Cockpit forecast completion per order ("Full PO" lot) – the same numbers as Home → Deliveries at risk. */
/** includeNoDue: also forecast orders without a due date (status grey) – stage tiles. */
export async function orderForecasts(opts: { includeNoDue?: boolean } = {}): Promise<Map<number, OrderForecast>> {
  const out = new Map<number, OrderForecast>();
  try {
    const today = istToday();
    const settings = await getCockpitSettings();
    const [cfg, plan, avg, galv] = await Promise.all([
      forecastSettings(settings),
      getPlanSettings(),
      avgDailyOutputKg(settings.outputWindowDays).catch(() => null),
      avgGalvTurnaroundDays().catch(() => null),
    ]);
    const { risks } = await deliveriesAtRisk(cfg, avg ?? settings.defaultDailyKg, galv, plan.diAlertDays, today, { includeNoDue: !!opts.includeNoDue });
    for (const r of risks) {
      if (r.lot !== 'Full PO' && out.has(r.orderId)) continue;
      if (r.lot === 'Full PO' || !out.has(r.orderId)) out.set(r.orderId, { due: r.due, forecast: r.forecast, slipDays: r.slipDays, status: r.status, stage: r.stage, steps: r.steps });
    }
  } catch (e) {
    console.error('[orderExec] forecast', e);
  }
  return out;
}
