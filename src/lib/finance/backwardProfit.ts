// Order-wise profit from the Tally history, mapped backward (Puja 05-12-2026: "abhi tally ka last 2 yrs ka data agya h
// usko backward mapping krk order wise profit assesment dikhao – earlier ek lot production k waqt ek hi part ka lot
// bnta h to us period ka cost usi order k against lot hoga"). Pure rules (tests/backwardProfit.test.ts).
//
//  - Sales (Tally T01) -> order by the order / SO ref, else by the dispatch challan.
//  - Direct cost: steel purchases (T05) -> order through our PO no. on the indent lines; job work / galvanising charges
//    (T06) -> order through the challan no. of the movement (kg split).
//  - Lot-wise period cost: in the old lot production one lot = one part of one order, so a month's cost that cannot be
//    tied directly (steel / zinc / consumables bought, unmatched job work, contractor labour) belongs to the orders
//    whose lots went out that month (GI-out / black sale), in proportion to their kg. A month with cost but no output
//    carries its cost to the next month with output (material bought before the lot runs). Cost after the last output
//    stays "not allocated" (shown, never spread on a guess).

export const COST_HEADS = ['STEEL', 'ZINC_GALV', 'JOB_WORK', 'CONSUMABLE', 'LABOUR', 'OVERHEAD'] as const;
export type CostHead = (typeof COST_HEADS)[number];
export const COST_HEAD_LABELS: Record<CostHead, string> = {
  STEEL: 'Steel (RM)',
  ZINC_GALV: 'Zinc / galvanising',
  JOB_WORK: 'Job work (other)',
  CONSUMABLE: 'Consumables / stores',
  LABOUR: 'Contractor labour',
  OVERHEAD: 'Overhead',
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** PO / SO / order reference key: letters + digits only, no "PO" / "NO" words ("PO No. LPIL/23-24/0123" -> "LPIL23240123"). */
export function refKey(s: string | null | undefined): string {
  return String(s ?? '')
    .toUpperCase()
    .replace(/\b(P\.?\s?O|S\.?\s?O|NO|NUMBER|DATED?|REF)\b\.?/g, ' ')
    .replace(/[^A-Z0-9]/g, '');
}

/** Cost head of a Tally purchase line: steel section = STEEL, zinc = ZINC_GALV, anything else bought = CONSUMABLE. */
export function purchaseHead(item: string | null | undefined, isSteel: boolean): CostHead {
  if (isSteel) return 'STEEL';
  if (/\bZINC\b|\bSPELTER\b/i.test(String(item ?? ''))) return 'ZINC_GALV';
  return 'CONSUMABLE';
}
/** Head of a Tally job-work line by its process / item. */
export function jobHead(process: string | null | undefined, item: string | null | undefined): CostHead {
  return /GALV|\bGI\b|H\.?D\.?G|ZINC/i.test(`${process ?? ''} ${item ?? ''}`) ? 'ZINC_GALV' : 'JOB_WORK';
}

export type Heads = Partial<Record<CostHead, number>>;
const add = (a: Heads, h: CostHead, v: number) => {
  a[h] = r2((a[h] ?? 0) + v);
};

/**
 * Lot-wise allocation of period costs. `pools`: month -> cost by head; `output`: month -> order key -> kg out that
 * month. A month's pool goes to its own output by kg share; without output it carries to the next month with output.
 * Returns cost per order by head, the carried amounts and what is left after the last output.
 */
export function allocatePeriods(pools: Map<string, Heads>, output: Map<string, Map<string, number>>): { byOrder: Map<string, Heads>; carried: { from: string; to: string; amount: number }[]; unallocated: Heads } {
  const months = [...new Set([...pools.keys(), ...output.keys()])].sort();
  const byOrder = new Map<string, Heads>();
  const carried: { from: string; to: string; amount: number }[] = [];
  let carry: Heads = {};
  let carryFrom: string | null = null;
  for (const m of months) {
    const pool: Heads = { ...carry };
    for (const [h, v] of Object.entries(pools.get(m) ?? {})) add(pool, h as CostHead, v ?? 0);
    const out = output.get(m);
    const total = out ? [...out.values()].reduce((a, b) => a + b, 0) : 0;
    if (!out || total <= 0) {
      if (Object.values(pool).some((v) => (v ?? 0) !== 0)) {
        carry = pool;
        carryFrom ??= m;
      }
      continue;
    }
    if (carryFrom) carried.push({ from: carryFrom, to: m, amount: r2(Object.values(carry).reduce((a, b) => a + (b ?? 0), 0)) });
    carry = {};
    carryFrom = null;
    for (const [order, kg] of out) {
      if (kg <= 0) continue;
      const share = kg / total;
      const cur = byOrder.get(order) ?? {};
      for (const [h, v] of Object.entries(pool)) add(cur, h as CostHead, (v ?? 0) * share);
      byOrder.set(order, cur);
    }
  }
  return { byOrder, carried, unallocated: carry };
}

/** Split an amount over keys in proportion to weights (all zero = equal). */
export function splitBy<K>(amount: number, weights: Map<K, number>): Map<K, number> {
  const tot = [...weights.values()].reduce((a, b) => a + Math.max(0, b), 0);
  const n = weights.size;
  const out = new Map<K, number>();
  for (const [k, w] of weights) out.set(k, r2(tot > 0 ? (amount * Math.max(0, w)) / tot : amount / Math.max(1, n)));
  return out;
}

export interface OrderPnl {
  key: string;
  sales: number;
  direct: Heads;
  allocated: Heads;
  overheadKg: number;
  outKg: number;
}
export interface OrderPnlOut extends OrderPnl {
  costByHead: Heads;
  totalCost: number;
  profit: number;
  vaPct: number | null;
  /** Share of the cost tied directly (by PO / challan), the rest is lot-wise by period. */
  directPct: number | null;
}

/** Totals per order: overhead = overheadPerKg × kg out; VA % on total cost (same basis as the costing). */
export function orderPnl(o: OrderPnl, overheadPerKg: number | null): OrderPnlOut {
  const costByHead: Heads = {};
  for (const h of COST_HEADS) {
    const v = (o.direct[h] ?? 0) + (o.allocated[h] ?? 0);
    if (v) costByHead[h] = r2(v);
  }
  if (overheadPerKg && o.outKg > 0) costByHead.OVERHEAD = r2((costByHead.OVERHEAD ?? 0) + overheadPerKg * o.outKg);
  const totalCost = r2(Object.values(costByHead).reduce((a, b) => a + (b ?? 0), 0));
  const direct = Object.values(o.direct).reduce((a, b) => a + (b ?? 0), 0);
  return {
    ...o,
    overheadKg: o.outKg,
    costByHead,
    totalCost,
    profit: r2(o.sales - totalCost),
    vaPct: totalCost > 0 ? r2(((o.sales - totalCost) / totalCost) * 100) : null,
    directPct: totalCost > 0 ? Math.round((direct / totalCost) * 100) : null,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Management review (Puja 05-12-2026: "overview management perspective review ke liye – EBITDA, stock movement").
// Month by month from the loaded Tally data only: revenue (T01 sales − credit notes + scrap sales), steel stock
// movement (T13 month-end closing, T05 purchases, scrap kg) valued at the month's average purchase rate, material
// consumed = purchases + stock decrease, then galvanising / job work / consumables / contractor labour.
// "EBITDA (operating)" = before fixed overheads (salaries, power, rent, admin – the Tally P&L is never loaded), so it
// is labelled as such; a month without its Tally stock shows the stock figures as null ("–"), never an estimate.

export interface MgmtIn {
  month: string;
  salesRs: number;
  scrapRs: number;
  scrapKg: number;
  steelBuyKg: number;
  steelBuyRs: number;
  /** Steel closing stock kg at the month end (Tally T13), null = not loaded. */
  closingKg: number | null;
  outKg: number;
  zincGalvRs: number;
  jobWorkRs: number;
  consumableRs: number;
  labourRs: number;
}
export interface MgmtOut extends MgmtIn {
  openingKg: number | null;
  consumedKg: number | null;
  rate: number | null;
  stockChangeRs: number | null;
  closingRs: number | null;
  revenueRs: number;
  materialRs: number;
  grossRs: number;
  ebitdaRs: number;
  ebitdaPct: number | null;
  costPerKg: number | null;
  salesPerKg: number | null;
  flags: string[];
}

export function managementMonths(openingKg: number | null, rows: MgmtIn[]): MgmtOut[] {
  let open = openingKg;
  let lastRate: number | null = null;
  return [...rows]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => {
      const flags: string[] = [];
      const rate = m.steelBuyKg > 0 ? m.steelBuyRs / m.steelBuyKg : lastRate;
      if (m.steelBuyKg > 0) lastRate = rate;
      const both = open !== null && m.closingKg !== null;
      const consumedKg = both ? open! + m.steelBuyKg - m.closingKg! - m.scrapKg : null;
      const stockChangeRs = both && rate !== null ? (open! - m.closingKg!) * rate : null;
      if (!both) flags.push('Tally stock not loaded – material = purchases');
      else if (rate === null) flags.push('No steel purchase rate yet – stock change not valued');
      const revenueRs = m.salesRs + m.scrapRs;
      const materialRs = m.steelBuyRs + (stockChangeRs ?? 0);
      const grossRs = revenueRs - materialRs - m.zincGalvRs - m.jobWorkRs;
      const ebitdaRs = grossRs - m.consumableRs - m.labourRs;
      const cost = materialRs + m.zincGalvRs + m.jobWorkRs + m.consumableRs + m.labourRs;
      const out: MgmtOut = {
        ...m,
        openingKg: open === null ? null : Math.round(open),
        consumedKg: consumedKg === null ? null : Math.round(consumedKg),
        rate: rate === null ? null : r2(rate),
        stockChangeRs: stockChangeRs === null ? null : r2(stockChangeRs),
        closingRs: m.closingKg !== null && rate !== null ? r2(m.closingKg * rate) : null,
        revenueRs: r2(revenueRs),
        materialRs: r2(materialRs),
        grossRs: r2(grossRs),
        ebitdaRs: r2(ebitdaRs),
        ebitdaPct: m.salesRs > 0 ? r2((ebitdaRs / revenueRs) * 100) : null,
        costPerKg: m.outKg > 0 ? r2(cost / m.outKg) : null,
        salesPerKg: m.outKg > 0 ? r2(m.salesRs / m.outKg) : null,
        flags,
      };
      if (m.closingKg !== null) open = m.closingKg;
      return out;
    });
}

/** Financial year of a month ("2025-04" -> "2025-26"). */
export const fyOfMonth = (m: string) => {
  const y = Number(m.slice(0, 4));
  const s = Number(m.slice(5, 7)) >= 4 ? y : y - 1;
  return `${s}-${String((s + 1) % 100).padStart(2, '0')}`;
};

/** FY totals of the monthly rows (opening = first month's, closing = last month's). */
export function fyTotals(months: MgmtOut[]) {
  const by = new Map<string, MgmtOut[]>();
  for (const m of months) by.set(fyOfMonth(m.month), [...(by.get(fyOfMonth(m.month)) ?? []), m]);
  return [...by.entries()].map(([fy, ms]) => {
    const s = (f: (m: MgmtOut) => number | null) => r2(ms.reduce((a, m) => a + (f(m) ?? 0), 0));
    const revenueRs = s((m) => m.revenueRs);
    const ebitdaRs = s((m) => m.ebitdaRs);
    const last = ms[ms.length - 1];
    return {
      fy,
      months: ms.length,
      salesRs: s((m) => m.salesRs),
      scrapRs: s((m) => m.scrapRs),
      revenueRs,
      materialRs: s((m) => m.materialRs),
      zincGalvRs: s((m) => m.zincGalvRs),
      jobWorkRs: s((m) => m.jobWorkRs),
      consumableRs: s((m) => m.consumableRs),
      labourRs: s((m) => m.labourRs),
      grossRs: s((m) => m.grossRs),
      ebitdaRs,
      ebitdaPct: revenueRs > 0 ? r2((ebitdaRs / revenueRs) * 100) : null,
      steelBuyKg: s((m) => m.steelBuyKg),
      consumedKg: ms.every((m) => m.consumedKg !== null) ? s((m) => m.consumedKg) : null,
      scrapKg: s((m) => m.scrapKg),
      outKg: s((m) => m.outKg),
      openingKg: ms[0].openingKg,
      closingKg: last.closingKg,
      closingRs: last.closingRs,
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Order cost centre (Puja 05-12-2026: "accounts will show a detailed view of all transactions and effect on the
// respective order cost – order wise cost centers"; "entry yha kuch ni hoga, only gaps highlight honge"). Every Tally
// line is listed against the order(s) it lands on with its basis; nothing is entered in the app.

/** Month whose lots carry a month's pooled cost: the same month if it has output, else the next month with output; null = none (not allocated). */
export function poolTargets(months: string[], output: Map<string, Map<string, number>>): Map<string, string | null> {
  const has = (m: string) => [...(output.get(m)?.values() ?? [])].some((v) => v > 0);
  const all = [...new Set([...months, ...output.keys()])].sort();
  const out = new Map<string, string | null>();
  let next: string | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    if (has(all[i])) next = all[i];
    out.set(all[i], next);
  }
  return out;
}

/** Share of an order in a month's lots (kg / all kg out that month). */
export function lotShare(output: Map<string, Map<string, number>>, month: string | null, order: string): { kg: number; total: number; share: number } | null {
  if (!month) return null;
  const o = output.get(month);
  const total = o ? [...o.values()].reduce((a, b) => a + Math.max(0, b), 0) : 0;
  const kg = o?.get(order) ?? 0;
  return total > 0 && kg > 0 ? { kg, total, share: kg / total } : null;
}
