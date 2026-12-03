/**
 * Home cockpit "Delivery risk" card (03-12-2026 r4): orders whose projected readiness is after the
 * committed / latest completion date. Pure (no DB) - unit tested in tests/deliveryRiskCard.test.ts.
 *
 *   committed date = the latest revised date told to the client for the lot (or the Full PO),
 *                    else the delivery due date (PO due / DI date + DI alert days);
 *   projected      = projected inspection readiness (readiness.ts, latest end of the range: RM date +
 *                    factory lead max, else the end of the stage before Inspection), else - no
 *                    inspection left - the cockpit completion forecast.
 * A lot is at risk when projected > committed; an order shows once, with its worst lot.
 */
import { daysBetween } from './forecast';
import { projectReadiness, type ForecastStepLike, type ReadinessSettings } from './readiness';

export interface RiskLotInput {
  key: string;
  orderId: number;
  order: string;
  client: string | null;
  lot: string;
  due: string | null;
  forecast: string;
  steps: ForecastStepLike[];
}

export interface ReadinessRiskRow {
  orderId: number;
  order: string;
  client: string | null;
  /** Worst lot of the order. */
  lot: string;
  committed: string;
  committedBasis: 'TOLD' | 'DUE';
  projected: string;
  projectedBasis: 'RM' | 'FORECAST' | 'COMPLETION';
  note: string;
  daysLate: number;
  /** Lots of this order that are late (>= 1). */
  lateLots: number;
}

export function readinessRisks(
  lots: RiskLotInput[],
  toldFor: (orderId: number, lotKey: string) => string | null,
  today: string,
  cfg: ReadinessSettings,
): ReadinessRiskRow[] {
  const byOrder = new Map<number, ReadinessRiskRow>();
  for (const l of lots) {
    const told = toldFor(l.orderId, l.key);
    const committed = told ?? l.due;
    if (!committed) continue;
    const ready = projectReadiness(l.steps, today, cfg);
    const projected = ready ? ready.readyTo : l.forecast;
    if (!projected || projected <= committed) continue;
    const row: ReadinessRiskRow = {
      orderId: l.orderId,
      order: l.order,
      client: l.client,
      lot: l.lot,
      committed,
      committedBasis: told ? 'TOLD' : 'DUE',
      projected,
      projectedBasis: ready ? ready.basis : 'COMPLETION',
      note: ready ? ready.note : 'completion forecast (no inspection left)',
      daysLate: daysBetween(committed, projected),
      lateLots: 1,
    };
    const cur = byOrder.get(l.orderId);
    if (!cur) byOrder.set(l.orderId, row);
    else if (row.daysLate > cur.daysLate) byOrder.set(l.orderId, { ...row, lateLots: cur.lateLots + 1 });
    else cur.lateLots++;
  }
  return [...byOrder.values()].sort((a, b) => b.daysLate - a.daysLate || a.order.localeCompare(b.order));
}
