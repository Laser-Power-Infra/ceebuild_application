import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ymd } from '@/lib/cockpit/forecast';
import { getPlanSettings } from '@/modules/settings/server';
import { listFlags } from '@/modules/overview/server/flags';
import { overviewStats } from '@/modules/overview/server/query';
import { CLIENT_LABEL_SQL, ORDER_STATS, STATUS_SQL } from '@/modules/orders/server/query';
import { ORDER_METRICS } from '@/modules/overview/server/query';
import { CLOSED_STATUSES } from '@/modules/orders/columns';
import { listPoProfit } from '@/modules/poIntake/server/poProgress';
import { vaFloors } from '@/modules/poIntake/server/vaFloor';
import { vaFloorLine, vaFloorSummary } from '@/lib/costing/vaFloor';
import type { PoProfitRow } from '@/lib/costing/poProgress';
import type { OrderFlag } from '@/modules/overview/types';
import { forecastSettings, getCockpitSettings } from './settings';
import { actionOwner } from '@/lib/cockpit/homeGroups';
import { avgGalvTurnaroundDays, factoryToday } from './factory';
import { deliveriesAtRisk } from './deliveries';
import { readinessRiskCard } from './completionHistory';
import { linkedReceiptsRs } from '@/modules/finance/server/receiptMap';
import { listActions, listFollowUps, safe } from './panels';
import { extraActions, extraFollowUps, loadExtras, loadFinance, type FinanceData } from './extras';
import { manualFollowUps, receivableFollowUps } from '@/modules/controls/server/followups';
import { boardVa, profitToDate } from '@/lib/cockpit/integrations';
import type { ActionItem, CockpitData, CockpitKpi, FactoryToday, OrderBoardRow } from '../types';
import { splitReceivables, type ReceivableSplit } from '@/lib/finance/receivableSplit';
import { groupCompanyOf } from '@/lib/accounts/matching';
import { isLaserClient } from '@/lib/orders/clientRef';

/** Each receivable ledger on its own line, group companies (master, else Laser / GMD names) apart (Puja 05-12-2026). */
async function receivableSplit(fin: FinanceData): Promise<ReceivableSplit | null> {
  if (!fin.receivables?.loaded) return null;
  const cos = await prisma.accGroupCompany.findMany({ select: { name: true, aliases: true } }).catch(() => []);
  const isGroup = (p: string) => !!groupCompanyOf(p, cos) || isLaserClient(p) || /\bg\.?\s*m\.?\s*d(alui)?\b/i.test(p);
  return splitReceivables(fin.receivables.byClient, isGroup);
}

const sql = Prisma.sql;

/** Today in India (yyyy-mm-dd). */
export const istToday = () => ymd(new Date(Date.now() + 5.5 * 3600000));

const TALLY_MISSING = 'Tally T11 (payables) not loaded';

/** Default next step per stage when no open action exists for the order. */
/** Owner of the default next step per stage (Puja 06-12-2026: "next step + owner" on each order). */
const OWNER_BY_STAGE: Record<string, string> = {
  'PO received': 'Office',
  'BOM uploaded': 'Tanmay',
  'BOM correct': 'Tanmay',
  'On hold': 'Puja',
  'RM indented': 'Purchase',
  'RM received': 'Tanmay',
  'In production': 'Tanmay',
  'Stage inspected': 'Tanmay',
  'At galvanising': 'Tanmay',
  Galvanised: 'Office',
  Inspected: 'Office',
  'DI issued': 'Office',
  'Part dispatched': 'Office',
  Dispatched: 'Billing',
  Billed: 'Accounts',
};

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

async function kpis(money: boolean, profit: PoProfitRow[] | null, fin: FinanceData, warnings: string[], split: ReceivableSplit | null = null, today = istToday()): Promise<CockpitKpi[]> {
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
  const rcptLinked = money ? await linkedReceiptsRs().catch(() => null) : null;
  const complete = (profit ?? []).filter((r) => !r.incomplete);
  const net = complete.reduce((a, r) => a + r.net, 0);
  const base = complete.reduce((a, r) => a + r.projectedCost + r.projectedInterest, 0);
  // VA vs floor (Puja 06-12-2026, rule 39): value-weighted over the open orders with a cost basis; floor per order basis.
  const vf = profit ? vaFloorSummary(profit, await vaFloors().catch(() => ({ weight: null, perSet: null }))) : null;
  // Profit to date: earned profit from the finance module (Tally), else the PO-progress estimate.
  const ptd = profitToDate(fin.overview?.orders ?? null, profit ? { net, orders: complete.length } : null);
  const rec = fin.receivables?.loaded ? fin.receivables : null;
  const pay = fin.payables?.loaded ? fin.payables : null;
  const receivable = rec ? rec.ageing.total : (st?.outstandingRs ?? null);
  const recOverdue = rec ? rec.ageing.overdue : (st?.overdueRs ?? null);
  const netPos = receivable !== null && pay ? receivable - pay.ageing.total : null;
  const out: CockpitKpi[] = [
    { key: 'pendingMt', label: 'Pending orders', value: pend?.mt ?? null, value2: money && pend ? pend.rs : null, asOf: pend ? today : null, unit: 'MT', sub: money && pend ? `${rs(pend.rs)} unbilled` : null, hint: 'Open app orders: BOM (else quoted) weight less dispatched; Rs = PO value less billed' },
    { key: 'dispatchedMonth', label: 'Dispatched this month', value: st?.dispatchedThisMonthMt ?? null, asOf: st ? today : null, unit: 'MT', hint: 'Dispatch register (app), this calendar month', tone: 'green' },
    { key: 'billed', label: 'Billed', value: st?.billedRs ?? null, unit: 'Rs', money: true, hint: 'Invoices entered in Billing & Collection (Tally sales T01 when loaded)' },
    {
      key: 'collected',
      label: 'Collected',
      value: st?.collectedRs ?? null,
      unit: 'Rs',
      money: true,
      // Puja 06-12-2026: Tally receipts linked to orders are app collections (Accounts › Tally receipts → orders).
      sub: rcptLinked !== null && rcptLinked > 0 ? `${rs(rcptLinked)} linked to orders` : null,
      hint: st?.moneySource === 'Tally' ? 'Tally receipts (T09); per order from the receipts linked to orders' : 'Collections in Billing & Collection, incl. Tally receipts linked to orders',
      tone: 'green',
    },
    { key: 'outstanding', label: 'Outstanding', value: st?.outstandingRs ?? null, unit: 'Rs', money: true, hint: 'Billed less collected less retention', tone: 'amber' },
    {
      key: 'profit',
      label: ptd.basis === 'earned' ? 'Profit to date (earned)' : 'Profit (estimate)',
      value: ptd.value,
      unit: 'Rs',
      money: true,
      sub: ptd.basis === 'earned' ? `${ptd.orders} order(s), Tally` : ptd.basis === 'estimate' ? 'estimate – PO progress' : null,
      hint:
        ptd.basis === 'earned'
          ? `Finance module: billed (T01) less cost of the dispatched quantity, over ${ptd.orders} order(s) whose cost heads are all known`
          : profit
            ? `Estimate: PO progress (cost to date + estimate to complete + interest) over ${complete.length} open PO(s) with a cost basis – earned profit needs Tally ${fin.loaded.T01 ? 'cost heads (T05 / T06 / T14)' : 'T01'}`
            : 'Admin only / PO progress not loaded',
      tone: ptd.value === null ? null : ptd.value < 0 ? 'red' : 'green',
    },
    {
      key: 'va',
      label: 'VA % achieved',
      value: vf?.avgPct ?? null,
      unit: '%',
      money: true,
      sub: vf ? vaFloorLine(vf) : null,
      floor: vf ? (vf.floors.perSet ?? vf.floors.weight) : null,
      hint: vf
        ? `Open orders (not quotes), as of today: total net / total (projected cost + interest), weighted by value. Cost to date at actual rates, balance at today's Costing Master rates (not the quote-day rate).${vf.noBasis ? ` ${vf.noBasis} order(s) without a cost basis left out.` : ''} Floor: per set / no. / m = Costing Master VA_FLOOR_PCT, per kg / MT = MIN_VA_PCT.`
        : 'Admin only / PO progress not loaded',
      tone: vf && vf.avgPct !== null ? (vf.below.length ? 'red' : null) : null,
    },
    {
      key: 'receivable',
      label: 'Total receivable',
      value: receivable,
      unit: 'Rs',
      money: true,
      sub: recOverdue !== null ? (split ? `overdue: customers ${rs(split.customerTotal.overdue)} · group cos ${rs(split.groupTotal.overdue)}` : `overdue ${rs(recOverdue)}`) : null,
      asOf: rec ? rec.asOnDate : st ? today : null,
      hint: rec ? `Tally T10 receivables as on ${rec.asOnDate} (overdue = past due date)` : 'App invoices less collections (Tally T10 not loaded)',
      tone: recOverdue ? 'red' : null,
    },
    {
      key: 'payable',
      label: 'Total payable',
      value: pay ? pay.ageing.total : null,
      unit: 'Rs',
      money: true,
      sub: pay ? `overdue ${rs(pay.ageing.overdue)}` : 'overdue –',
      value2: pay ? pay.ageing.dueSoon : null,
      asOf: pay ? pay.asOnDate : null,
      hint: pay ? `Tally T11 payables as on ${pay.asOnDate}; due in the next 7 days ${rs(pay.ageing.dueSoon)}` : TALLY_MISSING,
      tone: pay?.ageing.overdue ? 'amber' : null,
    },
    {
      key: 'net',
      label: 'Net position',
      value: netPos,
      unit: 'Rs',
      money: true,
      sub: netPos !== null && rec && pay ? `overdue net ${rs(rec.ageing.overdue - pay.ageing.overdue)}` : null,
      hint: netPos !== null ? `Receivable (${rec ? 'Tally T10' : 'app invoices'}) less payable (Tally T11)` : `Receivable less payable: ${TALLY_MISSING}`,
      tone: netPos === null ? null : netPos < 0 ? 'red' : 'green',
    },
  ];
  return money ? out : out.filter((k) => !k.money).map((k) => ({ ...k, sub: null }));
}

async function board(actions: ActionItem[], profit: PoProfitRow[] | null, fin: FinanceData, today: string): Promise<OrderBoardRow[]> {
  const rows = await prisma.$queryRaw<{ id: number; po: string; client: string | null; stage: string; bal: number | null; due: Date | null }[]>(sql`
    SELECT x.* FROM (
      SELECT o.id, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client, ${STATUS_SQL} AS stage,
        (greatest(coalesce(m.ordered_kg, 0) - coalesce(s.disp_wt, 0), 0) / 1000)::float AS bal, o.delivery_due AS due
      FROM orders o JOIN "docket-party-name" d ON d.id = o.docket_id ${ORDER_STATS} ${ORDER_METRICS}
      WHERE o.cancel_status IS NULL
    ) x WHERE x.stage NOT IN (${Prisma.join([...CLOSED_STATUSES])})
    ORDER BY x.due NULLS LAST, x.id`);
  const prof = new Map((profit ?? []).map((p) => [p.orderId, p]));
  const finBy = new Map((fin.overview?.orders ?? []).map((o) => [o.orderId, o]));
  const firstAction = new Map<number, ActionItem>();
  for (const a of actions) if (a.orderId && !firstAction.has(a.orderId)) firstAction.set(a.orderId, a);
  return rows.map((r) => {
    const due = r.due ? ymd(r.due) : null;
    const late = due && due < today ? Math.round((Date.parse(today) - Date.parse(due)) / 86400000) : null;
    const p = prof.get(r.id);
    const f = finBy.get(r.id);
    const va = boardVa(f, p ? { netPct: p.netPct, incomplete: p.incomplete } : undefined);
    return {
      orderId: r.id,
      po: r.po,
      client: r.client,
      stage: r.stage,
      nextAction: firstAction.get(r.id)?.action ?? NEXT_BY_STAGE[r.stage] ?? '–',
      nextOwner: (() => {
        const a = firstAction.get(r.id);
        return a ? actionOwner(a) : (OWNER_BY_STAGE[r.stage] ?? 'Office');
      })(),
      balanceMt: r.bal,
      due,
      daysLate: late,
      vaQuoted: f?.quotedVaPct ?? p?.quotedVaPct ?? null,
      vaActual: va.value,
      vaSource: va.source,
    };
  });
}

/** Everything on the Home cockpit. `money` = the viewer may see Rs (money.view); `admin` = PO profit. */
export async function cockpitData(opts: { money: boolean; admin: boolean }): Promise<CockpitData> {
  const today = istToday();
  const warnings: string[] = [];
  // Sources that do not depend on the flags / forecast start now and run alongside them.
  const extrasP = loadExtras(today, warnings);
  const finP = loadFinance(opts, warnings);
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
  // includeNoDue: a lot without a due date can still carry a revised date told to the client (Delivery risk card).
  const { risks: allLots, noDueDate } = await deliveriesAtRisk(fcfg, factory.avgDailyKg, galvTa, plan.diAlertDays, today, { includeNoDue: true }).catch((e) => {
    console.error('[cockpit] deliveries', e);
    warnings.push('Deliveries at risk: not loaded');
    return { risks: [], noDueDate: 0 };
  });
  const risks = allLots.filter((r) => r.due);
  const readinessRiskP = readinessRiskCard(allLots, today).catch((e) => {
    console.error('[cockpit] delivery risk', e);
    warnings.push('Delivery risk: not loaded');
    return [];
  });
  const [extras, fin, manualFu] = await Promise.all([extrasP, finP, safe('Manual follow-ups', warnings, manualFollowUps)]);
  const recSplit = opts.money ? await receivableSplit(fin).catch(() => null) : null;
  const fuExtra = [...extraFollowUps(extras, today, settings.followupFlagWd), ...manualFu, ...(fin.receivables?.loaded ? receivableFollowUps(fin.receivables.rows) : [])];
  const [actionsAll, followUps, kpiList] = await Promise.all([
    listActions(flags, risks, settings, today, warnings, extraActions(extras, fin, today), { tallyReceivables: !!fin.receivables?.loaded }),
    listFollowUps(flags, settings, fcfg.workDaysPerWeek, today, warnings, fuExtra),
    kpis(opts.money, profit, fin, warnings, recSplit, today),
  ]);
  const actions = opts.money ? actionsAll : actionsAll.filter((a) => !a.money);
  const boardRows = await board(actions, profit, fin, today).catch((e) => {
    console.error('[cockpit] board', e);
    warnings.push('Order board: not loaded');
    return [];
  });
  const readinessRisk = await readinessRiskP;
  // Monthly billed / collected from Tally (T01 / T09) for the Home sparklines (App Preview, 03-12-2026).
  const trend = fin.overview?.trend ?? null;
  return { today, money: opts.money, kpis: kpiList, actions, followUps, deliveries: risks, readinessRisk, noDueDate, board: boardRows, factory, settings, warnings, trend, receivableSplit: recSplit };
}
