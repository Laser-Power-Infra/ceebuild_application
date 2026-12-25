import 'server-only';
import { prisma } from '@/lib/prisma';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { UserError } from '@/lib/actionResult';
import { pickRate, type RateRow } from '@/lib/costing/calc';
import type { PoProgressResult } from '@/lib/costing/poProgress';
import {
  contractorRatePerKg,
  costOfDispatched,
  daysBlocked,
  earnedProfit,
  interestFor,
  monthTrend,
  notionalAfterActual,
  splitBankCharges,
  type BankChargeRow,
  projectedProfit,
  r2,
  rollUp,
  vaFlag,
  vaPct,
  unitLabour,
  type ContractLine,
  type ProdCount,
  type TrendEntry,
} from '@/lib/finance/profit';
import { productionCounts } from './labour';
import { contractorLabourDue, labourLabel } from '@/lib/planning/entryDetails';
import { allRates } from '@/modules/costing/server/master';
import { getPoProgressMany } from '@/modules/poIntake/server/poProgress';
import { HEAD_LABEL, type CostHead, type DrillItem, type FinanceOverview, type HeadKey, type OrderProfit } from '../types';
import { TRADING_NOTE } from '@/lib/orders/trading';
import { allocateTally, matchContext, tallyLoaded, type OrderTally } from './tally';
import { tallyStatus } from './tallyImport';
import { getPayablesSummary, getReceivablesSummary } from './outstanding';
import { bankChargeRowsByOrder } from '@/modules/accounts/server/banking';
import { buyRateOf, lossOnOld, moveRate, scrapValue, type OldMove } from '@/lib/finance/oldMaterial';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { oldMaterial } from './oldMaterial';

// Financial module – profit of an order at any point in time (Puja Agarwal, mail of 01-12-2026).
// Formulas: src/lib/finance/profit.ts. Revenue and the Tally cost heads come from the tl_* tables
// (T01, T05, T06, T09, T14); a head whose report is empty shows "–" with "Tally Tnn not loaded" –
// nothing is estimated in its place. Fabrication labour = contractor rate contract (vendor master,
// FAB_CONTRACTOR) × kg produced; overhead = Costing Master OVERHEAD_PER_KG of the month × kg produced;
// estimate to complete = the PO cost progress (Costing Master rates × balance BOM kg). The app's own
// cost-progress estimate is shown beside it, labelled, for reference only.
// Bank / BG / LC charges and actual interest come from acc_bank_charges allocated to the order (Accounts →
// Banking); actual interest booked to the order replaces the same amount of the notional INTEREST_PCT interest.

const today = () => new Date().toISOString().slice(0, 10);
const sumAmt = (xs: { amount: number }[]) => xs.reduce((a, x) => a + x.amount, 0);
const EMPTY: OrderTally = { sales: [], receipts: [], purchase: [], jobwork: [], stock: [] };

async function contractorLines(): Promise<ContractLine[]> {
  const rows = await prisma.vendorRateContract.findMany({
    where: { party: { vendorTypes: { has: 'FAB_CONTRACTOR' }, vendorStatus: 'ACTIVE' } },
    select: { partyId: true, process: true, rateBasis: true, rate: true, effectiveFrom: true, validTo: true, sizeFromMm: true, sizeToMm: true, party: { select: { name: true } } },
  });
  return rows.map((r) => ({
    partyId: r.partyId,
    partyName: r.party.name,
    process: r.process,
    rateBasis: r.rateBasis,
    rate: r.rate.toNumber(),
    effectiveFrom: r.effectiveFrom.toISOString().slice(0, 10),
    validTo: r.validTo ? r.validTo.toISOString().slice(0, 10) : null,
    sizeFromMm: r.sizeFromMm ? r.sizeFromMm.toNumber() : null,
    sizeToMm: r.sizeToMm ? r.sizeToMm.toNumber() : null,
  }));
}

interface Shared {
  loaded: Record<string, boolean>;
  rates: RateRow[];
  contracts: ContractLine[];
  /** Production entries per order with holes / weld m per piece (only for contractor lines per piece / hole / cut / weld). */
  prod: Map<number, ProdCount[]>;
  /** acc_bank_charges allocated per order (own order, else the instrument's order). */
  bank: Map<number, BankChargeRow[]>;
  /** Orders bought outside and supplied (KGN, Puja 17-12-2026): no contractor labour / overhead. */
  trading?: Set<number>;
  /** Old material moved between orders at scrap value (rule 311). */
  oldMoves: OldMove[];
  /** Steel Rs/kg each order paid (Tally RM purchase lines) – old purchase rate of a full bar moved on (Puja 25-12-2026). */
  buyRates?: Map<number, number | null>;
}

function computeOrder(order: { id: number; poNumber: string; client: string | null; project: string | null }, base: PoProgressResult, t: OrderTally, s: Shared, outstanding?: { receivable: number | null; payable: number | null; recNote: string | null; payNote: string | null }): OrderProfit {
  const asOf = base.asOf;
  const missing = new Set<string>();
  const incomplete: string[] = [];
  const head = (key: HeadKey, report: string | null, items: DrillItem[], source: string, extraNote: string | null = null): CostHead => {
    if (report && !s.loaded[report]) {
      missing.add(report);
      return { key, label: HEAD_LABEL[key], amount: null, source, note: `Tally ${report} not loaded`, items: [] };
    }
    return { key, label: HEAD_LABEL[key], amount: r2(sumAmt(items)), source, note: extraNote, items };
  };
  const purchase = (h: string) => t.purchase.filter((p) => p.head === h);
  const heads: CostHead[] = [];
  // RM: T05 RM lines + T14 issues. Both reports are needed.
  if (!s.loaded.T05 || !s.loaded.T14) {
    if (!s.loaded.T05) missing.add('T05');
    if (!s.loaded.T14) missing.add('T14');
    heads.push({ key: 'RM', label: HEAD_LABEL.RM, amount: null, source: 'Tally T05 + T14', note: `Tally ${[!s.loaded.T05 && 'T05', !s.loaded.T14 && 'T14'].filter(Boolean).join(' / ')} not loaded`, items: [] });
  } else heads.push(head('RM', null, [...purchase('RM'), ...t.stock], 'Tally T05 + T14'));
  // Rule 311 (Puja 25-12-2026): old material used here comes in at scrap value and goes off the order it was bought for.
  const oldItems: DrillItem[] = [];
  const buyRate = buyRateOf(purchase('RM'));
  for (const m of s.oldMoves) {
    const taken = m.toOrderId === order.id;
    if (!taken && m.fromOrderId !== order.id) continue;
    const scrap = pickRate(s.rates, 'SCRAP_RATE', null, m.date)?.value ?? null;
    const todayRm = pickRate(s.rates, 'RM_RATE', m.section, m.date)?.value ?? null;
    const oldRm = m.fromOrderId ? (s.buyRates?.get(m.fromOrderId) ?? null) : null;
    const { rate, basis } = moveRate(m.kind, scrap, todayRm, oldRm);
    const value = scrapValue(m.kg, rate);
    if (value === null) {
      incomplete.push(`Old material ${m.what}: ${m.kg === null ? 'standard kg/m not in the section master' : m.kind === 'BAR' ? 'RM rate of the section and the old purchase rate not known' : 'Costing Master SCRAP_RATE not set'}`);
      continue;
    }
    const loss = taken ? null : lossOnOld(m.kg!, buyRate, rate!);
    const other = taken ? (m.fromOrderId ? `from ${worksOrderNo(m.fromOrderId)}` : 'from old stock (order not traced)') : `to ${worksOrderNo(m.toOrderId)}`;
    oldItems.push({
      date: m.date, ref: m.ref, party: other, amount: taken ? value : -value, kg: m.kg,
      note: `${m.what}: ${r2(m.kg!)} kg × ${basis} Rs ${rate}/kg${taken ? '' : loss === null ? '; loss here not known (own purchase rate not loaded)' : `; bought at Rs ${buyRate}/kg – loss of this order Rs ${loss}`}`,
      href: `/finance/orders/${taken ? (m.fromOrderId ?? order.id) : m.toOrderId}`, source: 'Stock moved between orders',
    });
  }
  heads.push(head('OLD_MATERIAL', null, oldItems, 'Stock allocations / assignments × Costing Master SCRAP_RATE', oldItems.length ? null : 'No old material moved'));
  heads.push(head('GALV', 'T06', t.jobwork, 'Tally T06'));

  // Fabrication labour + overhead on the kg produced (production entries, dated).
  const traded = !!s.trading?.has(order.id);
  const produced = base.items.filter((i) => !traded && i.category === 'FAB' && i.basis !== 'ETC' && i.kg > 0);
  const fabItems: DrillItem[] = [];
  const ohItems: DrillItem[] = [];
  let fabMissing = false;
  let ohMissing = false;
  const hasKgLines = s.contracts.some((l) => (l.rateBasis ?? 'KG').toUpperCase() === 'KG');
  // Lines per piece / hole / cut / metre of weld × counts from production entries + drawing features.
  const unit = unitLabour(s.contracts, traded ? [] : (s.prod.get(order.id) ?? []));
  for (const u of unit.items) fabItems.push({ date: u.date, ref: u.ref, party: `${u.process} (${u.basis.toLowerCase()})`, amount: u.amount, kg: null, note: u.note, href: `/orders/${order.id}?tab=production`, source: 'Production entry × contractor rate' });
  for (const p of produced) {
    // In-house labour (user 05-12-2026): no contractor labour on the entry; overhead still applies.
    const inhouse = !contractorLabourDue(p.labourBy);
    const rate = inhouse ? { value: 0, processes: [] as { process: string }[] } : contractorRatePerKg(s.contracts, p.date);
    if (inhouse) fabItems.push({ date: p.date, ref: p.ref, party: labourLabel(p.labourBy), amount: 0, kg: p.kg, note: `${r2(p.kg)} kg – ${labourLabel(p.labourBy)}: no contractor labour`, href: `/orders/${order.id}?tab=production`, source: `Production entry (${labourLabel(p.labourBy)})` });
    else if (rate.value === null) {
      if (hasKgLines || !unit.hasUnitLines) fabMissing = true;
    } else fabItems.push({ date: p.date, ref: p.ref, party: rate.processes.map((x) => x.process).join(' + '), amount: p.kg * rate.value, kg: p.kg, note: `${r2(p.kg)} kg × Rs ${rate.value}/kg`, href: `/orders/${order.id}?tab=production`, source: 'Production entry × contractor rate' });
    const oh = pickRate(s.rates, 'OVERHEAD_PER_KG', null, p.date);
    if (!oh) ohMissing = true;
    else ohItems.push({ date: p.date, ref: p.ref, party: null, amount: p.kg * oh.value, kg: p.kg, note: `${r2(p.kg)} kg × Rs ${oh.value}/kg (from ${oh.effectiveFrom})`, href: `/orders/${order.id}?tab=production`, source: 'Production entry × Costing Master OVERHEAD_PER_KG' });
  }
  if (fabMissing) {
    incomplete.push('Fabrication contractor rate not in the vendor master');
    heads.push({ key: 'FAB_LABOUR', label: HEAD_LABEL.FAB_LABOUR, amount: null, source: 'Vendor master rate contracts', note: hasKgLines ? 'No per-kg fabrication contractor rate in force on a production date – check the effective dates in Vendor Master' : 'No fabrication contractor rate in force – add it in Vendor Master (type Fabrication contractor)', items: [] });
  } else if (unit.missing.length) {
    incomplete.push(`Contractor labour count missing: ${unit.missing[0]}${unit.missing.length > 1 ? ` (+${unit.missing.length - 1} more)` : ''}`);
    heads.push({ key: 'FAB_LABOUR', label: HEAD_LABEL.FAB_LABOUR, amount: null, source: 'Vendor master rate contracts × production counts', note: `– ${unit.missing.slice(0, 3).join('; ')}${unit.missing.length > 3 ? ` (+${unit.missing.length - 3} more)` : ''}`, items: [] });
  } else heads.push(head('FAB_LABOUR', null, fabItems, 'Vendor master rate contracts', traded ? TRADING_NOTE : produced.length ? null : 'No production yet'));
  if (ohMissing) {
    incomplete.push('Overhead Rs/kg (Costing Master OVERHEAD_PER_KG) not set for a production month');
    heads.push({ key: 'OVERHEAD', label: HEAD_LABEL.OVERHEAD, amount: null, source: 'Costing Master OVERHEAD_PER_KG', note: 'Set the monthly Rs/kg in Costing Master → Finance module', items: [] });
  } else heads.push(head('OVERHEAD', null, ohItems, 'Costing Master OVERHEAD_PER_KG'));

  heads.push(head('FREIGHT_IN', 'T05', purchase('FREIGHT_IN'), 'Tally T05 (freight inward)'));
  heads.push(head('FREIGHT_OUT', 'T05', purchase('FREIGHT_OUT'), 'Tally T05 (freight outward)'));
  heads.push(head('TESTING', 'T05', purchase('TESTING'), 'Tally T05 (NABL / inspection charges)'));
  heads.push(head('OTHER_PURCHASE', 'T05', purchase('OTHER'), 'Tally T05 (other purchases referring to the order)', 'Consumables are in the overhead Rs/kg, not here'));
  const rework = base.items.filter((i) => i.category === 'REWORK' && i.basis !== 'ETC').map((i) => ({ date: i.date, ref: i.ref, party: null, amount: i.amount, kg: null, note: i.note, href: `/orders/${order.id}`, source: 'App rework cost' }));
  heads.push(head('REWORK', null, rework, 'Rework orders (app)'));

  // Collection date for interest: actual last receipt once collected, else expected (PO cost progress).
  const billed = s.loaded.T01 ? r2(sumAmt(t.sales)) : null;
  const collected = s.loaded.T09 ? r2(sumAmt(t.receipts)) : null;
  const fullyCollected = billed !== null && collected !== null && billed > 0 && collected >= billed && base.progress.dispatchedPct >= 98;
  const lastReceipt = t.receipts.length ? t.receipts[t.receipts.length - 1].date : null;
  const collect = fullyCollected && lastReceipt ? { date: lastReceipt, basis: `collected – last receipt ${lastReceipt}` } : base.collection;
  const pct = base.interestPct.value;
  const interestItems: DrillItem[] = [];
  let interestProjected = 0;
  for (const h of heads.filter((x) => x.key !== 'OLD_MATERIAL')) // moved at scrap value: no money blocked by it
    for (const it of h.items) {
      const d = daysBlocked(it.date, collect.date, asOf);
      if (d.toDate > 0) interestItems.push({ date: it.date, ref: it.ref, party: it.party, amount: interestFor(it.amount, d.toDate, pct), kg: null, note: `Rs ${r2(it.amount)} × ${d.toDate} days × ${pct} %/30 days`, href: it.href, source: 'Interest' });
      interestProjected += interestFor(it.amount, d.projected, pct);
    }
  const anyUnknown = heads.some((h) => h.amount === null);
  // Bank / BG / LC charges + actual interest allocated to the order (Accounts → Banking), one drill item per charge row.
  const bank = splitBankCharges(s.bank.get(order.id) ?? []);
  const bankItem = (c: BankChargeRow): DrillItem => ({ date: c.date, ref: `Bank charge #${c.id}`, party: c.instrument, amount: c.amount, kg: null, note: [c.kind.replace(/_/g, ' ').toLowerCase(), c.narration].filter(Boolean).join(' – '), href: `/accounts/banking?charge=${c.id}#charge-${c.id}`, source: 'Accounts → Banking (acc_bank_charges)' });
  const notional = r2(sumAmt(interestItems));
  const notionalNet = notionalAfterActual(notional, bank.interestTotal);
  const interestHead: CostHead = anyUnknown
    ? { key: 'INTEREST', label: HEAD_LABEL.INTEREST, amount: null, source: `INTEREST_PCT ${pct} %/30 days to ${collect.date}`, note: 'Needs every cost head', items: [] }
    : {
        key: 'INTEREST',
        label: HEAD_LABEL.INTEREST,
        amount: notionalNet,
        source: `INTEREST_PCT ${pct} %/30 days; collection ${collect.basis}`,
        note: bank.interestTotal > 0 ? `Notional Rs ${notional} less actual interest booked Rs ${bank.interestTotal} (actual replaces notional)` : null,
        items: interestItems,
      };
  heads.push(interestHead);
  heads.push({ key: 'BANK_CHARGES', label: HEAD_LABEL.BANK_CHARGES, amount: bank.chargesTotal, source: 'Accounts → Banking: BG commission, LC, processing, other', note: bank.charges.length ? null : 'No bank / BG / LC charge allocated to this order', items: bank.charges.map(bankItem) });
  heads.push({ key: 'BANK_INTEREST', label: HEAD_LABEL.BANK_INTEREST, amount: bank.interestTotal, source: 'Accounts → Banking: interest, BOE / bill discounting', note: bank.interest.length ? null : 'No actual interest booked to this order', items: bank.interest.map(bankItem) });
  const interestToDate = interestHead.amount === null ? null : r2(interestHead.amount + bank.interestTotal);

  const knownCost = r2(heads.reduce((a, h) => a + (h.amount ?? 0), 0));
  const actualCost = anyUnknown ? null : knownCost;
  const etcItems = base.items.filter((i) => i.basis === 'ETC');
  const etc = r2(base.total.etc + etcItems.reduce((a, i) => a + i.interestProjected, 0));
  const projectedCost = actualCost === null ? null : r2(actualCost + etc + Math.max(0, interestProjected - Math.max(notional, bank.interestTotal)));
  const plannedKg = base.progress.plannedDispatchKg || base.progress.plannedBlackKg;
  const cod = projectedCost === null ? null : costOfDispatched(projectedCost, plannedKg, base.progress.dispatchedKg);
  // PO value before GST: the PO lines, else the order's basic / line value used by the cost progress.
  const poValue = base.total.poValue > 0 ? base.total.poValue : base.total.revenue > 0 ? base.total.revenue : null;
  const earned = earnedProfit(billed, cod);
  const projected = actualCost === null ? null : projectedProfit(poValue, actualCost, etc);
  const earnedVa = vaPct(billed, cod);
  const projectedVa = vaPct(poValue, projectedCost);
  const quoted = base.total.quotedVaPct;
  if (!s.loaded.T01) missing.add('T01');
  if (!s.loaded.T09) missing.add('T09');

  const trendEntries: TrendEntry[] = [
    ...t.sales.map((x) => ({ date: x.date, kind: 'BILLED' as const, amount: x.amount })),
    ...t.receipts.map((x) => ({ date: x.date, kind: 'COLLECTED' as const, amount: x.amount })),
    ...heads.flatMap((h) => h.items.map((x) => ({ date: x.date, kind: 'COST' as const, amount: x.amount }))),
  ];
  return {
    orderId: order.id,
    poNumber: order.poNumber,
    client: order.client,
    project: order.project,
    asOf,
    tallyMissing: [...missing].sort(),
    incomplete,
    poValue,
    billed: { value: billed, note: billed === null ? 'Tally T01 not loaded' : null },
    collected: { value: collected, note: collected === null ? 'Tally T09 not loaded' : null },
    billedItems: t.sales,
    collectedItems: t.receipts,
    heads,
    actualCost,
    knownCost,
    interestToDate,
    bankCharges: r2(bank.chargesTotal + bank.interestTotal),
    estimateToComplete: etc,
    projectedCost,
    costOfDispatched: cod,
    earnedProfit: earned,
    projectedProfit: projected,
    earnedVaPct: earnedVa,
    projectedVaPct: projectedVa,
    quotedVaPct: quoted,
    minVaPct: base.minVaPct,
    flag: vaFlag(earnedVa ?? projectedVa, quoted, base.minVaPct),
    kg: { planned: r2(plannedKg), produced: r2(base.progress.producedKg), dispatched: r2(base.progress.dispatchedKg) },
    receivable: { value: outstanding?.receivable ?? null, note: outstanding?.recNote ?? null },
    payable: { value: outstanding?.payable ?? null, note: outstanding?.payNote ?? null },
    appEstimate: { costToDate: base.total.costToDate, interestToDate: base.total.interestToDate, net: base.total.net, netPct: base.total.netPct },
    collection: collect,
    trend: monthTrend(trendEntries),
  };
}

/** Steel Rs/kg per order from its Tally RM purchase lines (old purchase rate of a full bar moved on). */
function buyRatesOf(alloc: Map<number, OrderTally>): Map<number, number | null> {
  const out = new Map<number, number | null>();
  for (const [id, t] of alloc) out.set(id, buyRateOf(t.purchase.filter((p) => p.head === 'RM')));
  return out;
}

async function shared(orderIds: number[]): Promise<Shared> {
  const [loaded, rates, contracts] = await Promise.all([tallyLoaded(), allRates(), contractorLines()]);
  const unitBases = new Set(contracts.map((c) => (c.rateBasis ?? 'KG').toUpperCase()).filter((b) => b !== 'KG'));
  const prod = unitBases.size ? await productionCounts(orderIds, unitBases.has('HOLE') || unitBases.has('RM_WELD')) : new Map<number, ProdCount[]>();
  const bank = await bankChargeRowsByOrder(orderIds);
  const oldMoves = (await oldMaterial()).moves;
  return { loaded, rates, contracts, prod, bank, oldMoves };
}

/** Revenue, actual cost to date, interest, earned / projected profit and VA % of one order (exported for the home cockpit). */
export async function getOrderProfit(orderId: number): Promise<OrderProfit> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, orderType: true, docket: { select: { partyName: true } } } });
  if (!order) throw new UserError('Order not found.');
  if (order.orderType === 'REWORK') throw new UserError('Rework order: its cost is booked against the parent PO.');
  const [s, ctx, baseMap, rec, pay] = await Promise.all([shared([orderId]), matchContext(), getPoProgressMany([orderId]), getReceivablesSummary(), getPayablesSummary()]);
  const base = baseMap.get(orderId);
  if (!base) throw new UserError('Order not found.');
  s.trading = ctx.trading;
  const alloc = await allocateTally(ctx);
  s.buyRates = buyRatesOf(alloc);
  const mine = <T extends { orderId: number | null; amount: number }>(rows: T[]) => r2(rows.filter((r) => r.orderId === orderId).reduce((a, r) => a + r.amount, 0));
  // Display label (Laser: State – project ref · PO dt); this view is per order, nothing is grouped by it.
  return computeOrder({ ...order, client: orderClientLabel(order) }, base, alloc.get(orderId) ?? EMPTY, s, {
    receivable: rec.loaded ? mine(rec.rows) : null,
    payable: pay.loaded ? mine(pay.rows) : null,
    recNote: rec.loaded ? null : rec.note,
    payNote: pay.loaded ? null : pay.note,
  });
}

/** Every PO (not cancelled, not rework): order rows, roll-ups order → project → client → company, month-wise trend. */
export async function getFinanceOverview(): Promise<FinanceOverview> {
  const orders = await prisma.order.findMany({
    where: { cancelStatus: null, orderType: { not: 'REWORK' } },
    orderBy: [{ poDate: 'asc' }, { id: 'asc' }],
    select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, docket: { select: { partyName: true } } },
  });
  const [s, ctx, baseMap, status] = await Promise.all([shared(orders.map((o) => o.id)), matchContext(), getPoProgressMany(orders.map((o) => o.id)), tallyStatus()]);
  s.trading = ctx.trading;
  const alloc = await allocateTally(ctx);
  s.buyRates = buyRatesOf(alloc);
  const rows: FinanceOverview['orders'] = [];
  const trend: TrendEntry[] = [];
  const rawClient = new Map<number, string | null>();
  let minVa = 8;
  const missing = new Set<string>();
  for (const o of orders) {
    const base = baseMap.get(o.id);
    if (!base) continue;
    const p = computeOrder({ ...o, client: o.client || o.docket.partyName }, base, alloc.get(o.id) ?? EMPTY, s);
    rawClient.set(o.id, p.client);
    minVa = p.minVaPct;
    p.tallyMissing.forEach((m) => missing.add(m));
    rows.push({
      orderId: p.orderId, poNumber: p.poNumber, client: orderClientLabel(o) ?? p.client, project: p.project, poValue: p.poValue, billed: p.billed.value, collected: p.collected.value,
      actualCost: p.actualCost, knownCost: p.knownCost, costOfDispatched: p.costOfDispatched, earnedProfit: p.earnedProfit, projectedProfit: p.projectedProfit,
      earnedVaPct: p.earnedVaPct, projectedVaPct: p.projectedVaPct, quotedVaPct: p.quotedVaPct, flag: p.flag, interestToDate: p.interestToDate, bankCharges: p.bankCharges,
      incomplete: p.incomplete, tallyMissing: p.tallyMissing, appNet: p.appEstimate.net,
    });
    for (const m of p.trend) trend.push({ date: `${m.month}-01`, kind: 'BILLED', amount: m.billed }, { date: `${m.month}-01`, kind: 'COST', amount: m.cost }, { date: `${m.month}-01`, kind: 'COLLECTED', amount: m.collected });
  }
  const earnedRows = rows.filter((r) => r.billed !== null && r.costOfDispatched !== null && r.earnedProfit !== null);
  // Roll-ups group by the raw client name (one row per client), not the per-order label.
  const profitRows = earnedRows.map((r) => ({ orderId: r.orderId, project: r.project, client: rawClient.get(r.orderId) ?? r.client, revenue: r.billed!, cost: r.costOfDispatched!, profit: r.earnedProfit! }));
  const allKnown = rows.length > 0 && earnedRows.length === rows.length;
  return {
    asOf: today(),
    tally: status.map((x) => ({ code: x.code, label: x.label, rows: x.rows, from: x.from, to: x.to, lastAt: x.lastRun?.at ?? null })),
    tallyMissing: [...missing].sort(),
    orders: rows,
    rollups: profitRows.length ? { project: rollUp(profitRows, 'project'), client: rollUp(profitRows, 'client'), company: rollUp(profitRows, 'company') } : null,
    rollupNote: !profitRows.length
      ? `No order has earned profit yet${missing.size ? ` – Tally ${[...missing].sort().join(', ')} not loaded` : ' (cost heads incomplete)'}.`
      : allKnown
        ? null
        : `${rows.length - earnedRows.length} of ${rows.length} orders left out (cost heads incomplete).`,
    trend: monthTrend(trend),
    minVaPct: minVa,
  };
}
