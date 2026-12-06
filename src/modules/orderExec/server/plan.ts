import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isPriority } from '@/lib/planning/prodStages';
import { PROCESSES, bottleneckOptions, capacityLoad, processOfOperation, processShares, sortPlan, type BottleneckOption, type LoadResult, type Process } from '@/lib/orderExec/capacity';
import { numSetting } from '@/lib/orderExec/settings';
import { getPlanSettings } from '@/modules/settings/server';
import { execSettings, istToday, logEdit, openOrders, optText } from './common';
import { orderForecasts } from './forecast';

const sql = Prisma.sql;

export interface MasterPlanRow {
  orderId: number;
  po: string;
  client: string | null;
  status: string;
  rank: number | null;
  priority: string | null;
  due: string | null;
  forecast: string | null;
  slipDays: number | null;
  risk: string | null;
  orderedKg: number;
  balanceKg: number;
  shares: Partial<Record<Process, number>>;
  routed: boolean;
}

export interface MasterPlan {
  rows: MasterPlanRow[];
  load: LoadResult;
  capacityKgDay: Record<Process, number>;
  capacitySource: Record<Process, string>;
  /** kind BACKLOG = overdue orders' balance (week null), WEEK = over capacity in that week. */
  bottlenecks: { process: Process; week: string | null; kind: 'BACKLOG' | 'WEEK'; overKg: number; options: BottleneckOption[] }[];
  workDaysPerWeek: number;
  pendingInputs: string[];
}

/** kg / day of a process from the machine master (capacity in kg per shift / day / hour), else the setting. */
async function capacities(s: Record<string, string>): Promise<{ kg: Record<Process, number>; source: Record<Process, string> }> {
  const machines = await prisma.machine.findMany({ where: { active: true } });
  const kg = {} as Record<Process, number>;
  const source = {} as Record<Process, string>;
  for (const p of PROCESSES) {
    let sum = 0;
    let n = 0;
    for (const m of machines) {
      const ops = [m.operation, ...m.processes];
      if (!ops.some((o) => processOfOperation(o) === p)) continue;
      const q = m.capacityQty?.toNumber() ?? 0;
      const unit = (m.capacityUnit ?? '').toUpperCase();
      if (!(q > 0) || !unit.includes('KG')) continue;
      const util = m.utilisationPct.toNumber() / 100;
      const perDay = unit.includes('HOUR') || unit.includes('/HR') ? q * m.hoursPerShift.toNumber() * m.shiftsPerDay : unit.includes('SHIFT') ? q * m.shiftsPerDay : q;
      sum += perDay * m.units * util;
      n++;
    }
    if (n) {
      kg[p] = Math.round(sum);
      source[p] = `${n} machine(s), machine master`;
    } else {
      kg[p] = numSetting(s, `CAP_KG_DAY_${p}`);
      source[p] = 'Execution settings (pending input)';
    }
  }
  return { kg, source };
}

export async function masterPlan(): Promise<MasterPlan> {
  const [orders, fcs, s, plan] = await Promise.all([openOrders(), orderForecasts(), execSettings(), getPlanSettings()]);
  const ids = orders.map((o) => o.id);
  const [setups, prios, marks] = await Promise.all([
    prisma.orderSetup.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, planRank: true } }),
    prisma.productionPriority.findMany({ where: { orderId: { in: ids } } }),
    ids.length
      ? prisma.$queryRaw<{ order_id: number; kg: number | null; holes: number; notches: number; bends: number; welds: number }[]>(sql`
          SELECT r.order_id, (SELECT sum(p.total_wt_kg) FROM bom_pieces p WHERE p.order_id = r.order_id AND upper(p.mark_no) = upper(r.mark_no))::float AS kg,
            r.holes, r.notches, r.bends, r.welds
          FROM piece_routings r WHERE r.order_id IN (${Prisma.join(ids)})`)
      : Promise.resolve([]),
  ]);
  const rank = new Map(setups.map((x) => [x.orderId, x.planRank]));
  const prio = new Map(prios.map((x) => [x.orderId, x.priority]));
  const rows: MasterPlanRow[] = sortPlan(
    orders.map((o) => {
      const f = fcs.get(o.id);
      const ordered = o.orderedKg ?? 0;
      const done = Math.max(o.cutKg ?? 0, o.dispKg ?? 0);
      const om = marks.filter((m) => m.order_id === o.id).map((m) => ({ kg: m.kg ?? 0, holes: m.holes, notches: m.notches, bends: m.bends, welds: m.welds }));
      return {
        orderId: o.id,
        po: o.po,
        client: o.client,
        status: o.status,
        rank: rank.get(o.id) ?? null,
        priority: prio.get(o.id) ?? null,
        due: o.due,
        dueDate: o.due,
        forecast: f?.forecast ?? null,
        slipDays: f?.slipDays ?? null,
        risk: f?.status ?? null,
        orderedKg: Math.round(ordered),
        balanceKg: Math.round(Math.max(0, ordered - done)),
        shares: processShares(om),
        routed: om.length > 0,
      };
    }),
  ).map(({ dueDate: _d, ...r }) => r);
  const cap = await capacities(s);
  const weeks = numSetting(s, 'PLAN_WEEKS');
  const wd = plan.workDaysPerWeek;
  const load = capacityLoad(
    rows.map((r) => ({ orderId: r.orderId, po: r.po, client: r.client, rank: r.rank ?? 9999, dueDate: r.due, balanceKg: r.balanceKg, shares: r.shares })),
    cap.kg,
    istToday(),
    weeks,
    wd,
  );
  const costs = {
    overtimeHoursDay: numSetting(s, 'OVERTIME_HOURS_DAY'),
    overtimeCostHour: numSetting(s, 'OVERTIME_COST_HOUR'),
    shiftHours: numSetting(s, 'SHIFT_HOURS'),
    extraShiftCost: numSetting(s, 'EXTRA_SHIFT_COST'),
    outsourceCostKg: numSetting(s, 'OUTSOURCE_COST_KG'),
    workDaysPerWeek: wd,
  };
  const bottlenecks: MasterPlan['bottlenecks'] = [];
  // Overdue backlog first, raised on its own (never added into this week).
  for (const p of PROCESSES)
    if (load.backlog[p] > 0) bottlenecks.push({ process: p, week: null, kind: 'BACKLOG', overKg: load.backlog[p], options: bottleneckOptions(load.backlog[p], cap.kg[p], costs) });
  for (const p of PROCESSES)
    load.cells[p].forEach((c, i) => {
      if (c.overKg > 0) bottlenecks.push({ process: p, week: load.weeks[i], kind: 'WEEK', overKg: c.overKg, options: bottleneckOptions(c.overKg, cap.kg[p], costs) });
    });
  const pending = await prisma.execSetting.findMany({ where: { pendingInput: true, grp: 'Production plan' }, select: { label: true } }).catch(() => []);
  return { rows, load, capacityKgDay: cap.kg, capacitySource: cap.source, bottlenecks, workDaysPerWeek: wd, pendingInputs: pending.map((p) => p.label) };
}

/** Puja's order priority: rank (1 = first) + High / Normal / Low (production_priority, used by the daily plan). */
export async function setPlanPriority(orderId: number, input: Record<string, unknown>, user: AuthUser) {
  const before = await prisma.orderSetup.findUnique({ where: { orderId } });
  if ('rank' in input) {
    const r = input.rank === '' || input.rank === null ? null : Number(input.rank);
    if (r !== null && (!Number.isInteger(r) || r <= 0)) throw new UserError('Rank must be 1, 2, 3 …');
    await prisma.orderSetup.upsert({ where: { orderId }, create: { orderId, planRank: r }, update: { planRank: r, updatedByName: user.name, updatedAt: new Date() } });
    await logEdit(user, 'order_setup', orderId, 'plan_rank', before?.planRank ?? null, r);
  }
  if ('priority' in input) {
    const p = String(input.priority ?? '').toUpperCase();
    const old = await prisma.productionPriority.findUnique({ where: { orderId } });
    if (!p) {
      if (old) await prisma.productionPriority.delete({ where: { orderId } });
    } else {
      if (!isPriority(p)) throw new UserError('Priority must be HIGH, NORMAL or LOW.');
      await prisma.productionPriority.upsert({ where: { orderId }, create: { orderId, priority: p, reason: optText(input.reason) ?? 'Master production plan', setBy: user.name, setById: user.id }, update: { priority: p, reason: optText(input.reason) ?? 'Master production plan', setBy: user.name, setById: user.id, setAt: new Date() } });
    }
    await logEdit(user, 'production_priority', orderId, 'priority', old?.priority ?? null, p || null);
  }
}
