import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { routeFromRegister } from '@/lib/planning/dailyPlan';
import { isOperation, type Operation } from '@/lib/planning/machines';
import { CUT_STAGES, orderRoute, plannedRoute } from '@/lib/planning/prodStages';

// Route of each mark of an order for the process-stages table on its part drawing (Puja 07-12-2026). Existing data
// only, same precedence as the machine plan: edited route (mark_route_override) > route on the mark's latest
// production card (from the drawing steps) > register PROCESS ROUTE > cutting only. Cutting only is left out (the
// drawing then derives the stages from the part geometry).

const upper = (s: string) => s.trim().toUpperCase();

export interface MarkRoute {
  ops: Operation[];
  source: 'EDITED' | 'DRAWING' | 'REGISTER';
}

/** Mark (upper case) -> route; marks with no route beyond cutting are not in the map. Never throws (empty map). */
export async function markRoutesFor(orderId: number): Promise<Map<string, MarkRoute>> {
  const out = new Map<string, MarkRoute>();
  try {
    const [overrides, cards, reg] = await Promise.all([
      prisma.markRouteOverride.findMany({ where: { orderId } }).catch(() => []),
      prisma.$queryRaw<{ mark: string; route: unknown }[]>(Prisma.sql`SELECT DISTINCT ON (upper(btrim(mark_no))) upper(btrim(mark_no)) AS mark, process_route AS route
        FROM production_card_line WHERE order_id = ${orderId} ORDER BY upper(btrim(mark_no)), card_line_id DESC`).catch(() => []),
      prisma.registerLine.findMany({ where: { orderId, duplicateOfId: null }, select: { markNo: true, route: true } }).catch(() => []),
    ]);
    // A higher source decides the mark even when it is cutting only (an edited "cutting only" is not overruled).
    const seen = new Set<string>();
    const set = (mark: string, ops: Operation[], source: MarkRoute['source']) => {
      if (seen.has(mark)) return;
      seen.add(mark);
      if (ops.some((o) => !CUT_STAGES.includes(o))) out.set(mark, { ops, source });
    };
    for (const r of overrides) if (r.markNo && r.route.length) set(upper(r.markNo), plannedRoute({ cutOp: 'CROPPING', edited: r.route }).ops, 'EDITED');
    for (const c of cards) {
      const ops = (Array.isArray(c.route) ? (c.route as { op?: string }[]) : []).map((x) => String(x?.op ?? '').toUpperCase()).filter(isOperation);
      if (c.mark && ops.length) set(c.mark, orderRoute(ops, (ops.find((x) => CUT_STAGES.includes(x)) as Operation | undefined) ?? 'CROPPING'), 'DRAWING');
    }
    for (const r of reg) if (r.markNo && r.route.length) set(upper(r.markNo), plannedRoute({ cutOp: 'CROPPING', registerOps: routeFromRegister(r.route) }).ops, 'REGISTER');
  } catch (e) {
    console.error('[part drawings] mark routes', orderId, e);
  }
  return out;
}

/** Route of one mark (any of its names: BOM mark, approved-drawing mark) or null. */
export function routeOf(routes: Map<string, MarkRoute>, ...marks: (string | null | undefined)[]): MarkRoute | null {
  for (const m of marks) {
    if (!m) continue;
    const r = routes.get(upper(m));
    if (r) return r;
  }
  return null;
}

/** Saw kerf per cut from Planning Settings (plan_settings.kerf_mm), null when not readable. */
export async function planKerfMm(): Promise<number | null> {
  try {
    const { getPlanSettings } = await import('@/modules/settings/server');
    const k = (await getPlanSettings()).kerfMm;
    return typeof k === 'number' && Number.isFinite(k) ? k : null;
  } catch {
    return null;
  }
}

export interface StageInfo {
  routes: Map<string, MarkRoute>;
  kerfMm: number | null;
}

/** Routes of the order's marks + the kerf, for the process stages of its part drawings. */
export async function stageInfoFor(orderId: number | null | undefined): Promise<StageInfo> {
  const [routes, kerfMm] = await Promise.all([orderId ? markRoutesFor(orderId) : Promise.resolve(new Map<string, MarkRoute>()), planKerfMm()]);
  return { routes, kerfMm };
}

/**
 * Puts the mark's route and the kerf on a part model when it has none yet (new drawings store them; a stored model
 * without them gets them when it is rendered – the stored record itself is not changed).
 */
export function withStageInfo<T extends { route?: string[] | null; routeSource?: string | null; kerfMm?: number | null }>(model: T, info: StageInfo, ...marks: (string | null | undefined)[]): T {
  if (model.route === undefined || model.route === null) {
    const r = routeOf(info.routes, ...marks);
    model.route = r ? [...r.ops] : null;
    model.routeSource = r?.source ?? null;
  }
  if (model.kerfMm === undefined || model.kerfMm === null) model.kerfMm = info.kerfMm;
  return model;
}
