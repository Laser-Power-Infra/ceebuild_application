import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ymd } from '@/lib/cockpit/forecast';
import { getPlanSettings } from '@/modules/settings/server';
import { listFlags } from '@/modules/overview/server/flags';
import { overviewStats } from '@/modules/overview/server/query';
import { ORDER_STATS, STATUS_SQL } from '@/modules/orders/server/query';
import { ORDER_METRICS } from '@/modules/overview/server/query';
import { CLOSED_STATUSES } from '@/modules/orders/columns';
import { listPoProfit } from '@/modules/poIntake/server/poProgress';
import type { PoProfitRow } from '@/lib/costing/poProgress';
import type { OrderFlag } from '@/modules/overview/types';
import { forecastSettings, getCockpitSettings } from './settings';
import { avgGalvTurnaroundDays, factoryToday } from './factory';
import { deliveriesAtRisk } from './deliveries';
import { listActions, listFollowUps, safe } from './panels';
import type { ActionItem, CockpitData, CockpitKpi, FactoryToday, OrderBoardRow } from '../types';

const sql = Prisma.sql;

/** Today in India (yyyy-mm-dd). */
export const istToday = () => ymd(new Date(Date.now() + 5.5 * 3600000));

const TALLY_MISSING = 'source not loaded (Tally T09/T10/T11)';

/** Default next step per stage when no open action exists for the order. */
const NEXT_BY_STAGE: Record<string, string> = {
  'PO received': 'Get / upload the client BOM',
  'BOM uploaded': 'Confirm the BOM',
  'BOM correct': 'Issue RM indent',
  'On hold': 'Decide hold',
  'RM indented': 'Receive RM',
  'RM received': 'Start production',
  'In production': 'Complete production',
  'Stage inspected': 'Send to galvanizer',
  'At galvanising': 'Get galvanised pieces back',
  Galvanised: 'Raise inspection call',
  Inspected: 'Get DI from client',
  'DI issued': 'Dispatch',
  'Part dispatched': 'Dispatch balance',
  Dispatched: 'Raise invoice',
  Billed: 'Collect payment',
};

async function kpis(money: boolean, profit: PoProfitRow[] | null, warnings: string[]): Promise<CockpitKpi[]> {
  const [st, pend] = await Promise.all([
    overviewStats().catch((e) => {
      console.error('[cockpit] stats', e);
      warnings.push('Headline stats: not loaded');
      return null;
    }),
    prisma
      .$queryRaw<{ mt: number; rs: number }[]>(sql`SELECT
          coalesce(sum(greatest(coalesce(m.ordered_kg, 0) - coalesce(s.disp_wt, 0), 0)), 0)::float / 1000 AS mt,
          coalesce(sum(greatest(coalesce(o.total_value, o.contract_value, 0) - coalesce(s.inv_total, 0), 0)), 0)::float AS rs
        FROM orders o ${ORDER_STATS} ${ORDER_METRICS}
        WHERE o.cancel_status IS NULL AND ${STATUS_SQL} NOT IN (${Prisma.join([...CLOSED_STATUSES])})`)
      .then((r) => r[0])
      .catch(() => null),
  ]);
  const rs = (n: number) => `Rs ${Math.round(n).toLocaleString('en-IN')}`;
  const complete = (profit ?? []).filter((r) => !r.incomplete);
  const net = complete.reduce((a, r) => a + r.net, 0);
  const base = complete.reduce((a, r) => a + r.projectedCost + r.projectedInterest, 0);
  const receivable = st?.outstandingRs ?? null;
  const out: CockpitKpi[] = [
    { key: 'pendingMt', label: 'Pending orders', value: pend?.mt ?? null, unit: 'MT', sub: money && pend ? `${rs(pend.rs)} unbilled` : null, hint: 'Open app orders: BOM (else quoted) weight less dispatched; Rs = PO value less billed' },
    { key: 'dispatchedMonth', label: 'Dispatched this month', value: st?.dispatchedThisMonthMt ?? null, unit: 'MT', hint: 'Dispatch register (app), this calendar month', tone: 'green' },
    { key: 'billed', label: 'Billed', value: st?.billedRs ?? null, unit: 'Rs', money: true, hint: 'Invoices entered in Billing & Collection (Tally sales T01 when loaded)' },
    { key: 'collected', label: 'Collected', value: st?.collectedRs ?? null, unit: 'Rs', money: true, hint: 'Collections entered in Billing & Collection', tone: 'green' },
    { key: 'outstanding', label: 'Outstanding', value: st?.outstandingRs ?? null, unit: 'Rs', money: true, hint: 'Billed less collected less retention', tone: 'amber' },
    {
      key: 'profit',
      label: 'Profit (projected net)',
      value: profit ? net : null,
      unit: 'Rs',
      money: true,
      hint: profit ? `PO progress (cost to date + estimate to complete + interest) over ${complete.length} open PO(s) with a cost basis` : 'Admin only / PO progress not loaded',
      tone: profit ? (net < 0 ? 'red' : 'green') : null,
    },
    {
      key: 'va',
      label: 'VA % achieved',
      value: profit && base > 0 ? (net / base) * 100 : null,
      unit: '%',
      money: true,
      hint: profit ? 'Net / (projected cost + interest), same basis as costing (VA on total cost incl. zinc)' : 'Admin only / PO progress not loaded',
      tone: profit && base > 0 ? ((net / base) * 100 < 8 ? 'red' : null) : null,
    },
    {
      key: 'receivable',
      label: 'Total receivable',
      value: receivable,
      unit: 'Rs',
      money: true,
      sub: st ? `overdue ${rs(st.overdueRs)}` : null,
      hint: 'App invoices less collections (Tally T09/T10 receivables when loaded)',
      tone: st?.overdueRs ? 'red' : null,
    },
    { key: 'payable', label: 'Total payable', value: null, unit: 'Rs', money: true, sub: 'overdue –', hint: TALLY_MISSING },
    { key: 'net', label: 'Net position', value: null, unit: 'Rs', money: true, hint: `Receivable less payable: ${TALLY_MISSING}` },
  ];
  return money ? out : out.filter((k) => !k.money).map((k) => ({ ...k, sub: null }));
}

async function board(actions: ActionItem[], profit: PoProfitRow[] | null, today: string): Promise<OrderBoardRow[]> {
  const rows = await prisma.$queryRaw<{ id: number; po: string; client: string | null; stage: string; bal: number | null; due: Date | null }[]>(sql`
    SELECT x.* FROM (
      SELECT o.id, o.po_number AS po, coalesce(nullif(o.client, ''), d.party_name) AS client, ${STATUS_SQL} AS stage,
        (greatest(coalesce(m.ordered_kg, 0) - coalesce(s.disp_wt, 0), 0) / 1000)::float AS bal, o.delivery_due AS due
      FROM orders o JOIN "docket-party-name" d ON d.id = o.docket_id ${ORDER_STATS} ${ORDER_METRICS}
      WHERE o.cancel_status IS NULL
    ) x WHERE x.stage NOT IN (${Prisma.join([...CLOSED_STATUSES])})
    ORDER BY x.due NULLS LAST, x.id`);
  const prof = new Map((profit ?? []).map((p) => [p.orderId, p]));
  const firstAction = new Map<number, string>();
  for (const a of actions) if (a.orderId && !firstAction.has(a.orderId)) firstAction.set(a.orderId, a.action);
  return rows.map((r) => {
    const due = r.due ? ymd(r.due) : null;
    const late = due && due < today ? Math.round((Date.parse(today) - Date.parse(due)) / 86400000) : null;
    const p = prof.get(r.id);
    return {
      orderId: r.id,
      po: r.po,
      client: r.client,
      stage: r.stage,
      nextAction: firstAction.get(r.id) ?? NEXT_BY_STAGE[r.stage] ?? '–',
      balanceMt: r.bal,
      due,
      daysLate: late,
      vaQuoted: p?.quotedVaPct ?? null,
      vaActual: p && !p.incomplete ? p.netPct : null,
    };
  });
}

/** Everything on the Home cockpit. `money` = the viewer may see Rs (money.view); `admin` = PO profit. */
export async function cockpitData(opts: { money: boolean; admin: boolean }): Promise<CockpitData> {
  const today = istToday();
  const warnings: string[] = [];
  const settings = await getCockpitSettings();
  const [fcfg, plan] = await Promise.all([forecastSettings(settings), getPlanSettings()]);
  const [flags, factory, galvTa, profit] = await Promise.all([
    safe<OrderFlag>('Red flags', warnings, () => listFlags()),
    factoryToday(today, settings.outputWindowDays, settings.defaultDailyKg).catch((e): FactoryToday => {
      console.error('[cockpit] factory', e);
      warnings.push('Factory today: not loaded');
      return { date: today, machines: [], bottleneck: null, avgDailyKg: null, avgSource: 'not loaded' };
    }),
    avgGalvTurnaroundDays().catch(() => null),
    opts.admin
      ? listPoProfit().catch((e) => {
          console.error('[cockpit] profit', e);
          warnings.push('PO profit: not loaded');
          return null;
        })
      : Promise.resolve(null),
  ]);
  const { risks, noDueDate } = await deliveriesAtRisk(fcfg, factory.avgDailyKg, galvTa, plan.diAlertDays, today).catch((e) => {
    console.error('[cockpit] deliveries', e);
    warnings.push('Deliveries at risk: not loaded');
    return { risks: [], noDueDate: 0 };
  });
  const [actionsAll, followUps, kpiList] = await Promise.all([
    listActions(flags, risks, settings, today, warnings),
    listFollowUps(flags, settings, fcfg.workDaysPerWeek, today, warnings),
    kpis(opts.money, profit, warnings),
  ]);
  const actions = opts.money ? actionsAll : actionsAll.filter((a) => !a.money);
  const boardRows = await board(actions, profit, today).catch((e) => {
    console.error('[cockpit] board', e);
    warnings.push('Order board: not loaded');
    return [];
  });
  return { today, money: opts.money, kpis: kpiList, actions, followUps, deliveries: risks, noDueDate, board: boardRows, factory, settings, warnings };
}
