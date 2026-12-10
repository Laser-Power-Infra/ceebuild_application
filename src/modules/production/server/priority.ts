import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { defaultPriority, isPriority, PRIORITY_LABEL, priorityRank, type Priority } from '@/lib/planning/prodStages';
import type { RiskStatus } from '@/lib/cockpit/forecast';
import { audit } from '@/modules/rm/server/common';
import type { OrderPriorityRow } from '../dailyPlanTypes';

// Production priority per order (M14 gaps, Puja build guide 01-12-2026): default High / Normal / Low
// from the delivery due date and the Home-cockpit forecast slip (src/lib/cockpit/forecast.ts, same
// inputs as "Deliveries at risk"); Admin can set it by hand (production_priority, logged). The daily
// plan fills bars and machines in this order.

const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export interface OrderPriority {
  orderId: number;
  priority: Priority;
  rank: number;
  source: 'MANUAL' | 'AUTO';
  why: string;
}

type Forecasts = { byOrder: Map<number, { status: RiskStatus; slipDays: number | null; forecastDate: string; due: string | null }>; lowSlack: number };
/** Forecast kept for a few minutes: the stage lists (galvanising OUT, Stage entry …) read the order priority on every load. */
const FORECAST_TTL_MS = 5 * 60_000;
let forecastMemo: { at: number; value: Promise<Forecasts> } | null = null;

function forecasts(): Promise<Forecasts> {
  if (forecastMemo && Date.now() - forecastMemo.at < FORECAST_TTL_MS) return forecastMemo.value;
  const value = computeForecasts();
  forecastMemo = { at: Date.now(), value };
  value.catch(() => (forecastMemo = null));
  return value;
}

/** Forecast (worst lot) per order from the cockpit's delivery forecast; empty map when it cannot be computed. */
async function computeForecasts(): Promise<Forecasts> {
  // Loaded lazily: the cockpit's factory panel imports the daily plan server module.
  const [{ deliveriesAtRisk }, { avgDailyOutputKg, avgGalvTurnaroundDays }, { forecastSettings, getCockpitSettings }, { getPlanSettings }] = await Promise.all([
    import('@/modules/cockpit/server/deliveries'),
    import('@/modules/cockpit/server/factory'),
    import('@/modules/cockpit/server/settings'),
    import('@/modules/settings/server'),
  ]);
  const settings = await getCockpitSettings();
  const byOrder = new Map<number, { status: RiskStatus; slipDays: number | null; forecastDate: string; due: string | null }>();
  try {
    const [cfg, plan, avg, galv] = await Promise.all([forecastSettings(settings), getPlanSettings(), avgDailyOutputKg(settings.outputWindowDays).catch(() => null), avgGalvTurnaroundDays().catch(() => null)]);
    const { risks } = await deliveriesAtRisk(cfg, avg, galv, plan.diAlertDays, istToday());
    const rank = { red: 0, amber: 1, green: 2, grey: 3 } as const;
    for (const r of risks) {
      const cur = byOrder.get(r.orderId);
      if (!cur || rank[r.status] < rank[cur.status]) byOrder.set(r.orderId, { status: r.status, slipDays: r.slipDays, forecastDate: r.forecast, due: r.due });
    }
  } catch (e) {
    console.error('[daily plan] priority forecast', e);
  }
  return { byOrder, lowSlack: settings.priorityLowSlackDays };
}

/** Priority of the given orders (manual, else default). */
export async function orderPriorities(orderIds: number[]): Promise<Map<number, OrderPriority>> {
  const out = new Map<number, OrderPriority>();
  if (!orderIds.length) return out;
  const [manual, orders, fc] = await Promise.all([
    prisma.productionPriority.findMany({ where: { orderId: { in: orderIds } } }),
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, deliveryDue: true } }),
    forecasts(),
  ]);
  const man = new Map(manual.map((m) => [m.orderId, m]));
  for (const o of orders) {
    const m = man.get(o.id);
    if (m && isPriority(m.priority)) {
      out.set(o.id, { orderId: o.id, priority: m.priority, rank: priorityRank(m.priority), source: 'MANUAL', why: `set by ${m.setBy ?? '–'}${m.reason ? `: ${m.reason}` : ''}` });
      continue;
    }
    const f = fc.byOrder.get(o.id) ?? null;
    const d = defaultPriority({ due: f?.due ?? day(o.deliveryDue), forecast: f }, fc.lowSlack);
    out.set(o.id, { orderId: o.id, priority: d.priority, rank: priorityRank(d.priority), source: 'AUTO', why: d.why });
  }
  return out;
}

/** Rows for the Daily Plan priority panel (orders with open BOM balance). */
export async function priorityRows(orders: { orderId: number; poNumber: string; client: string | null; deliveryDue: string | null; openPieces: number; openKg: number | null }[]): Promise<OrderPriorityRow[]> {
  const p = await orderPriorities(orders.map((o) => o.orderId));
  return orders
    .map((o) => {
      const x = p.get(o.orderId);
      return { ...o, priority: x?.priority ?? 'NORMAL', label: PRIORITY_LABEL[x?.priority ?? 'NORMAL'], source: x?.source ?? 'AUTO', why: x?.why ?? '' };
    })
    .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || (a.deliveryDue ?? '9999').localeCompare(b.deliveryDue ?? '9999'));
}

/** Set (HIGH / NORMAL / LOW) or clear ("AUTO") an order's production priority; logged. */
export async function setOrderPriority(orderId: number, value: unknown, reasonIn: unknown, user: AuthUser) {
  const v = String(value ?? '').trim().toUpperCase();
  const reason = String(reasonIn ?? '').trim().slice(0, 300) || null;
  if (v !== 'AUTO' && !isPriority(v)) throw new UserError('Choose High, Normal, Low or Auto.');
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true } });
    if (!order) throw new UserError('Order not found.');
    const before = await tx.productionPriority.findUnique({ where: { orderId } });
    if (v === 'AUTO') {
      if (before) await tx.productionPriority.delete({ where: { orderId } });
    } else {
      await tx.productionPriority.upsert({ where: { orderId }, create: { orderId, priority: v, reason, setBy: user.name, setById: user.id }, update: { priority: v, reason, setBy: user.name, setById: user.id, setAt: new Date() } });
    }
    await audit(tx, user, 'production_priority', orderId, 'priority', before?.priority ?? 'AUTO', `${v}${reason ? ` (${reason})` : ''}`);
    return { orderId, poNumber: order.poNumber, priority: v };
  });
}

