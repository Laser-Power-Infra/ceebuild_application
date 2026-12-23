/**
 * Job-work / galvanising bills -> app orders (Puja 06-12-2026, "matching order for each of the 478 bills"). Pure (tested).
 *
 * Rules, in this order (the first rule that names orders decides):
 *  1 REF      the order ref saved in Tally on the bill – never overridden: it links only to the order of that ref
 *             (PO no. / Tally SO / alias); a ref that is not an app order goes to Fix ("never create a duplicate order").
 *  2 CHALLAN  the galvaniser's challan / DC no. on the bill -> our OUT challan (app galvanising challan, gate sheet,
 *             Tally job-work movement / delivery note) -> the order of that challan.
 *  3 SALES    our sales invoices to the client in the weeks after the bill (JW_ORDER_SALES_DAYS), same section / item
 *             words, sold kg close to the billed (galvanised) kg (JW_ORDER_KG_TOL_PCT).
 *  4 RUNNING  galvaniser + kg + date window: orders that sent material OUT to this party in the window before the bill
 *             (JW_LEGACY_WINDOW_DAYS) with kg close to the billed kg.
 * One order = auto link (recorded); several = Fix with the top candidates; none = Fix ("no order" = repairs, trials,
 * own use – marked by Accounts with a reason).
 * Fix list 8 (Puja 06-12-2026, back-map every old T06 bill from 01-04-2025): a "–" / NA ref is no ref; rule 3 keeps
 * only the orders that sent material to this job worker before the bill when any did; a bill without qty still lists
 * the orders that sent material to the party in the window (Fix candidates, never linked by themselves).
 */
/** A Tally order ref that is really written ("–", "-", NA, NIL, NONE = no ref). Anything else is a ref, never overridden. */
export const jwHasRef = (ref: string | null | undefined) => {
  const s = String(ref ?? '').trim();
  return !!s && !/^(?:[-–—.\s]+|N\.?\s?A\.?|NIL|NONE|NO)$/i.test(s);
};

export type JwRule = 'REF' | 'CHALLAN' | 'MOVEMENT' | 'SALES' | 'RUNNING';
export const JW_RULE_LABEL: Record<JwRule, string> = {
  REF: 'Tally order ref on the bill',
  CHALLAN: 'Challan / DC no. -> our OUT challan',
  MOVEMENT: 'Material movement sheet (returned docket, by kg)',
  SALES: 'Sales to the client after the bill (similar kg)',
  RUNNING: 'Galvaniser + kg + date (orders running then)',
};
export const JW_AUTO_LABEL = (r: JwRule) => `Auto – ${JW_RULE_LABEL[r]}`;

export interface JwBill {
  key: string;
  party: string;
  partyId: number | null;
  date: string;
  /** Challan / DC refs written on the bill (site tags already removed). */
  refs: string[];
  /** Tally order ref of the bill (any line). */
  orderRef: string | null;
  /** Billed kg (null = no qty in the Tally bill). */
  kg: number | null;
  /** Item / process words of the bill (sections, item names). */
  items: string[];
}

/** A movement of material with the order it belongs to (OUT to the job worker or IN back). */
export interface JwOrderMove {
  id: string;
  source: string;
  dir: 'OUT' | 'IN';
  date: string;
  partyId: number | null;
  party: string | null;
  challanNo: string | null;
  kg: number;
  orderIds: number[];
}

/** A Tally sale line already linked to an order (sales <-> order mapping). */
export interface JwSale {
  orderId: number;
  date: string;
  kg: number;
  items: string[];
}

export interface JwCandidate {
  orderId: number;
  rule: JwRule;
  why: string;
  /** 0..1 – 1 for a ref / challan hit. */
  score: number;
  kg?: number | null;
}

export interface JwMatch {
  state: 'LINK' | 'UNCLEAR' | 'NONE';
  rule: JwRule | null;
  orderId: number | null;
  candidates: JwCandidate[];
  why: string;
  /** The bill's Tally ref names no app order. */
  refNotInApp: string | null;
  /** One truck with marks of several orders: the bill shared by kg (shares add up to 1). */
  parts?: { orderId: number; share: number }[];
}

export interface JwMatchOpts {
  /** Order ids of a Tally order ref (empty = not an app order). */
  ordersOfRef: (ref: string) => number[];
  partyOk: (m: { partyId: number | null; party: string | null }) => boolean;
  salesDays: number;
  windowDays: number;
  kgTolPct: number;
  /** Orders open at a date (PO on / before it and not closed before it). */
  runningAt: (orderId: number, date: string) => boolean;
}

const day = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`) / 86_400_000;
export const normChallan = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
const STOP = new Set(['MS', 'GI', 'HDG', 'THE', 'AND', 'FOR', 'WITH', 'OF', 'ITEM', 'NOS', 'KG', 'KGS', 'MT', 'JOB', 'WORK', 'CHARGES', 'CHARGE', 'GALVANISING', 'GALVANIZING', 'GALVANISED', 'GALVANIZED', 'LABOUR', 'HOT', 'DIP', 'DIPPED', 'ZINC', 'COATING']);
const words = (s: string) => s.toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w));
/** Share of the bill's item words found in the sold items (0..1); a bill without item words = 1 (no test). */
export function itemFit(billItems: string[], saleItems: string[]): number {
  const b = new Set(billItems.flatMap(words));
  if (!b.size) return 1;
  const s = new Set(saleItems.flatMap(words));
  let hit = 0;
  for (const w of b) if (s.has(w)) hit++;
  return hit / b.size;
}
const close = (a: number, b: number, tolPct: number) => b > 0 && Math.abs(a - b) / b <= tolPct / 100;

function decide(cands: JwCandidate[], rule: JwRule, whyOne: string, whyMany: string): JwMatch {
  const ids = [...new Set(cands.map((c) => c.orderId))];
  if (ids.length === 1) return { state: 'LINK', rule, orderId: ids[0], candidates: cands, why: whyOne, refNotInApp: null };
  return { state: 'UNCLEAR', rule, orderId: null, candidates: cands.sort((a, b) => b.score - a.score), why: whyMany, refNotInApp: null };
}

export function matchJwBill(bill: JwBill, moves: JwOrderMove[], sales: JwSale[], o: JwMatchOpts): JwMatch {
  // 1 Tally order ref – never overridden ("–" / NA = no ref).
  if (jwHasRef(bill.orderRef) && bill.orderRef) {
    const ids = o.ordersOfRef(bill.orderRef);
    if (ids.length) return decide(ids.map((id) => ({ orderId: id, rule: 'REF', why: `Tally order ref "${bill.orderRef}"`, score: 1 })), 'REF', `Tally order ref "${bill.orderRef}"`, `Tally order ref "${bill.orderRef}" names ${ids.length} orders`);
    return { state: 'UNCLEAR', rule: 'REF', orderId: null, candidates: [], why: `Tally order ref "${bill.orderRef}" is not an app order – book the PO (never a duplicate order) or pick the order`, refNotInApp: bill.orderRef };
  }
  // 2 Challan / DC no. -> our OUT challan (or the galvaniser's IN challan of the same lot) -> order.
  const refs = new Set(bill.refs.map(normChallan).filter(Boolean));
  if (refs.size) {
    const hit = moves.filter((m) => m.orderIds.length && m.challanNo && refs.has(normChallan(m.challanNo)) && o.partyOk(m));
    if (hit.length) {
      const kgBy = new Map<number, number>();
      for (const m of hit) for (const id of m.orderIds) kgBy.set(id, (kgBy.get(id) ?? 0) + m.kg / m.orderIds.length);
      const cands = [...kgBy].map(([orderId, kg]) => ({ orderId, rule: 'CHALLAN' as const, why: `challan ${[...new Set(hit.filter((m) => m.orderIds.includes(orderId)).map((m) => `${m.challanNo} (${m.source} ${m.dir} ${m.date})`))].join(', ')}`, score: 1, kg: Math.round(kg) }));
      return decide(cands, 'CHALLAN', cands[0].why, `the bill's challans carry material of ${cands.length} orders`);
    }
  }
  const d0 = day(bill.date);
  // Orders that sent material OUT to this job worker in the window before the bill (kg per order).
  const sentKg = new Map<number, number>();
  for (const m of moves)
    if (m.dir === 'OUT' && m.orderIds.length && o.partyOk(m) && day(m.date) <= d0 && day(m.date) >= d0 - o.windowDays)
      for (const id of m.orderIds) sentKg.set(id, (sentKg.get(id) ?? 0) + m.kg / m.orderIds.length);
  // 3 Sales to the client in the weeks after the bill, similar kg and items.
  if (bill.kg && bill.kg > 0) {
    const by = new Map<number, { kg: number; items: string[] }>();
    for (const s of sales) {
      const d = day(s.date);
      if (d < d0 || d > d0 + o.salesDays) continue;
      const x = by.get(s.orderId) ?? { kg: 0, items: [] };
      x.kg += s.kg;
      x.items.push(...s.items);
      by.set(s.orderId, x);
    }
    const cands: JwCandidate[] = [];
    for (const [orderId, x] of by) {
      const fit = itemFit(bill.items, x.items);
      if (fit < 0.5 || !close(x.kg, bill.kg, o.kgTolPct)) continue;
      cands.push({ orderId, rule: 'SALES', why: `sold ${Math.round(x.kg)} kg within ${o.salesDays} days after the bill (billed ${Math.round(bill.kg)} kg)`, score: 0.6 + 0.4 * (1 - Math.abs(x.kg - bill.kg) / bill.kg), kg: Math.round(x.kg) });
    }
    // Back-mapping: an order that sent material to this job worker before the bill comes first (others dropped).
    const sent = cands.filter((c) => sentKg.has(c.orderId));
    if (sent.length) for (const c of sent) c.why += ' · material sent to this job worker before the bill';
    const use = sent.length ? sent : cands;
    if (use.length) return decide(use, 'SALES', use[0].why, `${use.length} orders sold a similar kg after the bill`);
    // 4 Galvaniser + kg + date window against the orders running then.
    const outs = moves.filter((m) => m.dir === 'OUT' && m.orderIds.length && o.partyOk(m) && day(m.date) <= d0 && day(m.date) >= d0 - o.windowDays);
    const kgBy = new Map<number, number>();
    for (const m of outs) for (const id of m.orderIds) if (o.runningAt(id, bill.date)) kgBy.set(id, (kgBy.get(id) ?? 0) + m.kg / m.orderIds.length);
    const run: JwCandidate[] = [...kgBy].filter(([, kg]) => close(kg, bill.kg!, o.kgTolPct)).map(([orderId, kg]) => ({ orderId, rule: 'RUNNING', why: `sent ${Math.round(kg)} kg to the party in the ${o.windowDays} days before the bill (billed ${Math.round(bill.kg!)} kg)`, score: 0.5 + 0.4 * (1 - Math.abs(kg - bill.kg!) / bill.kg!), kg: Math.round(kg) }));
    if (run.length) return decide(run, 'RUNNING', run[0].why, `${run.length} running orders sent a similar kg to the party`);
    // Nearest running orders as hints (never linked by themselves).
    const near = [...kgBy].map(([orderId, kg]) => ({ orderId, rule: 'RUNNING' as const, why: `sent ${Math.round(kg)} kg to the party before the bill (billed ${Math.round(bill.kg!)} kg)`, score: Math.max(0, 0.4 * (1 - Math.abs(kg - bill.kg!) / Math.max(kg, bill.kg!))), kg: Math.round(kg) }));
    if (near.length) return { state: 'UNCLEAR', rule: null, orderId: null, candidates: near.sort((a, b) => b.score - a.score).slice(0, 5), why: 'no order fits the bill kg – nearest running orders of this party listed', refNotInApp: null };
  }
  // No qty in the Tally bill: the orders that sent material to the party in the window are listed (never linked).
  if (!(bill.kg && bill.kg > 0)) {
    const hint = [...sentKg].filter(([id]) => o.runningAt(id, bill.date)).map(([orderId, kg]) => ({ orderId, rule: 'RUNNING' as const, why: `sent ${Math.round(kg)} kg to the party in the ${o.windowDays} days before the bill (no qty in the Tally bill)`, score: 0.3, kg: Math.round(kg) }));
    if (hint.length) return { state: 'UNCLEAR', rule: null, orderId: null, candidates: hint.sort((a, b) => (b.kg ?? 0) - (a.kg ?? 0)).slice(0, 5), why: 'no ref or challan, and no qty in the Tally bill – orders that sent material to the party listed', refNotInApp: null };
  }
  return { state: 'NONE', rule: null, orderId: null, candidates: [], why: bill.kg ? 'no ref, challan, sale or running order found' : 'no ref or challan, and no qty in the Tally bill', refNotInApp: null };
}

// ------------------------------------------------------------------ back-mapping figures

export interface JwLinkedBill {
  party: string;
  orderId: number;
  date: string;
  amount: number;
  /** Billed (galvanised) kg; null = no qty. */
  kg: number | null;
  /** Black kg sent for the same order / party (from the OUT movements), null = not known. */
  blackKg: number | null;
}

/** Galvanising cost per order (sum of linked bill amounts) and Rs/kg where kg is known. */
export function costPerOrder(bills: JwLinkedBill[]): { orderId: number; bills: number; amount: number; kg: number; rsPerKg: number | null }[] {
  const by = new Map<number, { bills: number; amount: number; kg: number }>();
  for (const b of bills) {
    const x = by.get(b.orderId) ?? { bills: 0, amount: 0, kg: 0 };
    x.bills++;
    x.amount += b.amount;
    x.kg += b.kg ?? 0;
    by.set(b.orderId, x);
  }
  return [...by].map(([orderId, x]) => ({ orderId, bills: x.bills, amount: Math.round(x.amount), kg: Math.round(x.kg), rsPerKg: x.kg > 0 ? Math.round((x.amount / x.kg) * 100) / 100 : null })).sort((a, b) => b.amount - a.amount);
}

/** Per galvaniser: actual Rs/kg (bills with qty), weight gain % (galv vs black where both are known) = zinc pick-up. */
export function perGalvaniser(bills: JwLinkedBill[]): { party: string; bills: number; kg: number; amount: number; rsPerKg: number | null; gainPct: number | null; gainBills: number }[] {
  const by = new Map<string, { party: string; bills: number; kg: number; amount: number; galv: number; black: number; gainBills: number }>();
  for (const b of bills) {
    const k = b.party.toUpperCase().trim();
    const x = by.get(k) ?? { party: b.party, bills: 0, kg: 0, amount: 0, galv: 0, black: 0, gainBills: 0 };
    x.bills++;
    if (b.kg) {
      x.kg += b.kg;
      x.amount += b.amount;
    }
    if (b.kg && b.blackKg && b.blackKg > 0) {
      x.galv += b.kg;
      x.black += b.blackKg;
      x.gainBills++;
    }
    by.set(k, x);
  }
  return [...by.values()]
    .map((x) => ({ party: x.party, bills: x.bills, kg: Math.round(x.kg), amount: Math.round(x.amount), rsPerKg: x.kg > 0 ? Math.round((x.amount / x.kg) * 100) / 100 : null, gainPct: x.black > 0 ? Math.round(((x.galv - x.black) / x.black) * 10000) / 100 : null, gainBills: x.gainBills }))
    .sort((a, b) => b.amount - a.amount);
}

/** Weight-gain band for new lots from history: the middle 80 % of the per-bill gains of a galvaniser (P10..P90). */
export function gainBand(gainsPct: number[]): { p10: number; p50: number; p90: number; n: number } | null {
  const g = gainsPct.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (g.length < 3) return null;
  const at = (p: number) => g[Math.min(g.length - 1, Math.max(0, Math.round((g.length - 1) * p)))];
  return { p10: at(0.1), p50: at(0.5), p90: at(0.9), n: g.length };
}

/** One AI reading of a job-work bill: the order it names (null = cannot tell) and why. */
export interface JwAiRead { orderId: number | null; why: string | null }

/**
 * Puja 23-12-2026: an AI pick is applied only when both independent readings name the same order, that order is one of
 * the rules' candidates, is not a trading order and its PO is not dated after the bill. Returns why not, else null.
 */
export function jwAiAgree(billDate: string, cands: { orderId: number }[], orders: Map<number, { po: string; poDate: string | null; trading: boolean }>, a: JwAiRead, b: JwAiRead): string | null {
  if (!a.orderId || !b.orderId) return 'AI cannot tell';
  if (a.orderId !== b.orderId) return `the two AI readings differ (${orders.get(a.orderId)?.po ?? a.orderId} / ${orders.get(b.orderId)?.po ?? b.orderId})`;
  const o = orders.get(a.orderId);
  if (!o || !cands.some((c) => c.orderId === a.orderId)) return 'AI named an order the rules do not offer';
  if (o.trading) return 'AI named a trading order';
  if (o.poDate && o.poDate > billDate) return 'AI named an order with a PO dated after the bill';
  return null;
}
