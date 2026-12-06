import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { challanKey } from '@/lib/legacy/s6Map';
import { orderRefKeys } from '@/lib/finance/salesOrderMatch';
import { isRmItem, kgOfQty } from '@/lib/finance/takeover';
import { allocatePeriods, fyTotals, jobHead, lotShare, managementMonths, orderPnl, poolTargets, purchaseHead, refKey, splitBy, type CostHead, type Heads, type MgmtIn, type MgmtOut, type OrderPnlOut } from '@/lib/finance/backwardProfit';

// Order-wise profit from the Tally history, mapped backward (Puja 05-12-2026). See src/lib/finance/backwardProfit.ts.
// Reads the tl_* tables (Tally as loaded), the legacy history (lg_order, lg_indent_line, lg_movement_link, lg_dispatch)
// and the app orders / indents / GI-out challans; writes nothing.

const sql = Prisma.sql;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const month = (d: Date) => d.toISOString().slice(0, 7);
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface OrderInfo {
  key: string;
  orderId: number | null;
  lgOrderId: number | null;
  poNo: string;
  poDate: string | null;
  client: string | null;
  project: string | null;
  state: string | null;
}
export interface BackwardProfit {
  from: string;
  to: string;
  rows: (OrderPnlOut & { info: OrderInfo })[];
  totals: { sales: number; cost: number; profit: number; directCost: number; allocatedCost: number };
  unmatchedSales: { count: number; amount: number; sample: { voucher: string | null; date: string | null; party: string | null; ref: string | null; amount: number }[] };
  carried: { from: string; to: string; amount: number }[];
  unallocated: Heads;
  poolByMonth: { month: string; pool: number; outKg: number }[];
  mgmt: MgmtOut[];
  fy: ReturnType<typeof fyTotals>;
  notes: string[];
  /** Only when asked for one order (orderLedger): every transaction and its effect on that order. */
  ledger?: LedgerEntry[];
  /** Gaps of that order (data that does not match at some level). */
  gaps?: string[];
}

/** One Tally / app transaction and what it does to one order (Puja 05-12-2026 order cost-centre ledger). */
export interface LedgerEntry {
  date: string | null;
  kind: 'SALE' | 'COST';
  head: CostHead | null;
  source: string;
  voucher: string | null;
  party: string | null;
  item: string | null;
  ref: string | null;
  /** Whole voucher amount (credit notes negative). */
  voucherAmount: number;
  /** Part of it that falls on this order. */
  amount: number;
  share: number;
  how: 'DIRECT' | 'LOT';
  basis: string;
}

async function q<T>(p: Promise<T>, fb: T, what: string, notes: string[]): Promise<T> {
  try {
    return await p;
  } catch (e) {
    notes.push(`${what}: not read (${(e as Error).message.split('\n')[0].slice(0, 80)})`);
    return fb;
  }
}

export async function backwardProfit(from: string, to: string, ledgerFor?: string): Promise<BackwardProfit> {
  const notes: string[] = [];
  const ledger: LedgerEntry[] = [];
  const gaps: string[] = [];
  type PoolItem = { month: string; e: Omit<LedgerEntry, 'amount' | 'share' | 'how' | 'basis'> };
  const poolItems: PoolItem[] = [];
  const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)} %`;
  const dFrom = new Date(`${from}T00:00:00Z`);
  const dTo = new Date(`${to}T23:59:59Z`);

  // ---------------------------------------------------------------- orders + reference index
  const [lgOrders, appOrders] = await Promise.all([
    q(prisma.$queryRaw<{ id: number; po_no: string | null; po_spellings: string | null; tally_so_no: string | null; po_date: Date | null; client: string | null; project: string | null; state: string | null; order_id: number | null }[]>(sql`
      SELECT id, po_no, po_spellings, tally_so_no, po_date, client, project, state, order_id FROM lg_order`), [], 'Legacy orders (lg_order)', notes),
    prisma.order.findMany({ select: { id: true, poNumber: true, poDate: true, client: true, project: true, state: true } }),
  ]);
  const info = new Map<string, OrderInfo>();
  const lgKey = new Map<number, string>();
  for (const o of appOrders) info.set(`A${o.id}`, { key: `A${o.id}`, orderId: o.id, lgOrderId: null, poNo: o.poNumber, poDate: ymd(o.poDate), client: o.client, project: o.project, state: o.state });
  for (const o of lgOrders) {
    const k = o.order_id ? `A${o.order_id}` : `L${o.id}`;
    lgKey.set(o.id, k);
    const cur = info.get(k);
    if (cur) cur.lgOrderId = o.id;
    else info.set(k, { key: k, orderId: o.order_id, lgOrderId: o.id, poNo: o.po_no ?? `Legacy #${o.id}`, poDate: ymd(o.po_date), client: o.client, project: o.project, state: o.state });
  }
  const refIdx = new Map<string, string>();
  const addRef = (ref: string | null | undefined, k: string) => {
    const r = refKey(ref);
    if (r.length >= 4 && !refIdx.has(r)) refIdx.set(r, k);
  };
  for (const o of appOrders) addRef(o.poNumber, `A${o.id}`);
  for (const o of lgOrders) {
    const k = lgKey.get(o.id)!;
    addRef(o.po_no, k);
    addRef(o.tally_so_no, k);
    for (const s of String(o.po_spellings ?? '').split(/[|;\n]+/)) addRef(s, k);
  }
  // Tally order refs saved on app orders by the sales <-> order mapping (Puja 06-12-2026).
  const aliasRows = await prisma.$queryRaw<{ alias_key: string; order_id: number }[]>(sql`SELECT alias_key, order_id FROM order_ref_aliases`).catch(() => []);
  const aliasIdx = new Map(aliasRows.map((a) => [a.alias_key, `A${a.order_id}`]));
  const byRef = (ref: string | null | undefined) => {
    const r = refKey(ref);
    if (r.length >= 4 && refIdx.has(r)) return refIdx.get(r)!;
    for (const k of orderRefKeys(ref)) if (aliasIdx.has(k)) return aliasIdx.get(k)!;
    return null;
  };

  // ---------------------------------------------------------------- output kg per month per order (lots going out)
  const [lgOut, appOut] = await Promise.all([
    q(prisma.$queryRaw<{ d: Date; challan_no: string | null; lg_order_id: number; kg: number | null }[]>(sql`
      SELECT m.move_date AS d, m.challan_no, m.lg_order_id, coalesce(m.kg_std, m.kg_legacy)::float AS kg FROM lg_movement_link m
      WHERE m.move_type IN ('GAL OUT', 'SALE') AND m.lg_order_id IS NOT NULL AND m.move_date BETWEEN ${dFrom} AND ${dTo}
        AND NOT EXISTS (SELECT 1 FROM lg_row_flags f WHERE f.lg_row_id = m.lg_row_id AND (f.excluded_reason IS NOT NULL OR f.duplicate_of IS NOT NULL))`), [], 'Legacy movements (lg_movement_link)', notes),
    prisma.$queryRaw<{ d: Date; challan_no: string; order_id: number; kg: number | null }[]>(sql`
      SELECT challan_date AS d, challan_no, order_id, black_wt_kg::float AS kg FROM galv_challans WHERE direction = 'OUT' AND challan_date BETWEEN ${dFrom} AND ${dTo}`),
  ]);
  const output = new Map<string, Map<string, number>>();
  const outKg = new Map<string, number>();
  const putOut = (m: string, k: string, kg: number) => {
    const mm = output.get(m) ?? new Map<string, number>();
    mm.set(k, (mm.get(k) ?? 0) + kg);
    output.set(m, mm);
    outKg.set(k, (outKg.get(k) ?? 0) + kg);
  };
  const lgChallans = new Set<string>();
  // Challan -> order kg (for job-work charges by challan).
  const challanOrders = new Map<string, Map<string, number>>();
  const putChallan = (c: string | null, k: string, kg: number) => {
    const ck = challanKey(c);
    if (!ck) return;
    const m = challanOrders.get(ck) ?? new Map<string, number>();
    m.set(k, (m.get(k) ?? 0) + kg);
    challanOrders.set(ck, m);
  };
  for (const r of lgOut) {
    const k = lgKey.get(r.lg_order_id);
    if (!k || !r.kg) continue;
    putOut(month(r.d), k, r.kg);
    putChallan(r.challan_no, k, r.kg);
    if (r.challan_no) lgChallans.add(challanKey(r.challan_no));
  }
  for (const r of appOut) {
    if (!r.kg || lgChallans.has(challanKey(r.challan_no))) continue;
    putOut(month(r.d), `A${r.order_id}`, r.kg);
    putChallan(r.challan_no, `A${r.order_id}`, r.kg);
  }

  // ---------------------------------------------------------------- sales -> orders
  const sales = new Map<string, number>();
  const [tlSales, links, lgDisp, noOrder] = await Promise.all([
    q(prisma.$queryRaw<{ id: bigint; guid: string; voucher_no: string | null; d: Date; party_name: string | null; order_ref: string | null; dispatch_ref: string | null; amt: number | null; vt: string | null }[]>(sql`
      SELECT id, guid, voucher_no, voucher_date AS d, party_name, order_ref, dispatch_ref, taxable_value::float AS amt, voucher_type AS vt FROM tl_sales WHERE voucher_date BETWEEN ${dFrom} AND ${dTo}`), [], 'Tally T01 sales', notes),
    q(prisma.$queryRaw<{ tl_row_id: bigint; order_id: number; share: number }[]>(sql`SELECT tl_row_id, order_id, share::float AS share FROM tl_order_links WHERE tl_table = 'tl_sales'`), [], 'Tally sales links', notes),
    q(prisma.$queryRaw<{ challan_no: string | null; lg_order_id: number | null; order_id: number | null }[]>(sql`SELECT challan_no, lg_order_id, order_id FROM lg_dispatch WHERE challan_no IS NOT NULL`), [], 'Legacy dispatches', notes),
    // "No order – scrap / misc sale" (sales <-> order mapping): not an unmapped sale.
    prisma.$queryRaw<{ guid: string }[]>(sql`SELECT tl_sales_guid AS guid FROM tally_sale_no_order`).catch(() => []),
  ]);
  const noOrderGuids = new Set(noOrder.map((x) => x.guid));
  const linkBy = new Map<string, { order_id: number; share: number }[]>();
  for (const l of links) linkBy.set(String(l.tl_row_id), [...(linkBy.get(String(l.tl_row_id)) ?? []), l]);
  const dispIdx = new Map<string, string>();
  for (const d of lgDisp) {
    const k = d.order_id ? `A${d.order_id}` : d.lg_order_id ? lgKey.get(d.lg_order_id) : null;
    const ck = challanKey(d.challan_no);
    if (k && ck && !dispIdx.has(ck)) dispIdx.set(ck, k);
  }
  const mg = new Map<string, MgmtIn>();
  const mm = (m: string) => {
    let x = mg.get(m);
    if (!x) mg.set(m, (x = { month: m, salesRs: 0, scrapRs: 0, scrapKg: 0, steelBuyKg: 0, steelBuyRs: 0, closingKg: null, outKg: 0, zincGalvRs: 0, jobWorkRs: 0, consumableRs: 0, labourRs: 0 }));
    return x;
  };
  for (const [m, o] of output) mm(m).outKg += [...o.values()].reduce((a, b) => a + b, 0);
  for (const s of tlSales) if (s.amt) mm(month(s.d)).salesRs += (/credit/i.test(s.vt ?? '') ? -1 : 1) * s.amt;
  const unmatched: BackwardProfit['unmatchedSales'] = { count: 0, amount: 0, sample: [] };
  for (const s of tlSales) {
    const amt = s.amt ?? 0;
    if (!amt) continue;
    const sign = /credit/i.test(s.vt ?? '') ? -1 : 1;
    const l = linkBy.get(String(s.id));
    if (l?.length) {
      for (const x of l) {
        sales.set(`A${x.order_id}`, r2((sales.get(`A${x.order_id}`) ?? 0) + sign * amt * x.share));
        if (ledgerFor === `A${x.order_id}`)
          ledger.push({ date: ymd(s.d), kind: 'SALE', head: null, source: 'Tally T01 sale', voucher: s.voucher_no, party: s.party_name, item: null, ref: s.order_ref ?? s.dispatch_ref, voucherAmount: sign * amt, amount: r2(sign * amt * x.share), share: x.share, how: 'DIRECT', basis: `Linked on Accounts → Order Cost Mapping (${pct(x.share)})` });
      }
      continue;
    }
    const k = byRef(s.order_ref) ?? (s.dispatch_ref ? (dispIdx.get(challanKey(s.dispatch_ref)) ?? null) : null);
    if (k) {
      sales.set(k, r2((sales.get(k) ?? 0) + sign * amt));
      if (ledgerFor === k)
        ledger.push({ date: ymd(s.d), kind: 'SALE', head: null, source: 'Tally T01 sale', voucher: s.voucher_no, party: s.party_name, item: null, ref: s.order_ref ?? s.dispatch_ref, voucherAmount: sign * amt, amount: r2(sign * amt), share: 1, how: 'DIRECT', basis: byRef(s.order_ref) ? `Order ref ${s.order_ref} on the invoice` : `Dispatch challan ${s.dispatch_ref}` });
      continue;
    }
    if (noOrderGuids.has(s.guid)) continue;
    unmatched.count++;
    unmatched.amount = r2(unmatched.amount + sign * amt);
    if (unmatched.sample.length < 50) unmatched.sample.push({ voucher: s.voucher_no, date: ymd(s.d), party: s.party_name, ref: s.order_ref ?? s.dispatch_ref, amount: sign * amt });
  }

  // ---------------------------------------------------------------- costs: direct (PO / challan) or period pool
  const direct = new Map<string, Heads>();
  const addDirect = (k: string, h: CostHead, v: number) => {
    const cur = direct.get(k) ?? {};
    cur[h] = r2((cur[h] ?? 0) + v);
    direct.set(k, cur);
  };
  const pools = new Map<string, Heads>();
  const addPool = (m: string, h: CostHead, v: number) => {
    const cur = pools.get(m) ?? {};
    cur[h] = r2((cur[h] ?? 0) + v);
    pools.set(m, cur);
  };
  const [pur, lgInd, appInd, jobs, bills] = await Promise.all([
    q(prisma.$queryRaw<{ d: Date; voucher_no: string | null; party_name: string | null; item_name: string | null; order_ref: string | null; qty: number | null; uom: string | null; amount: number | null }[]>(sql`
      SELECT voucher_date AS d, voucher_no, party_name, item_name, order_ref, qty::float AS qty, uom, amount::float AS amount FROM tl_purchase WHERE voucher_date BETWEEN ${dFrom} AND ${dTo}`), [], 'Tally T05 purchases', notes),
    q(prisma.$queryRaw<{ po_no: string | null; lg_order_id: number | null; kg: number | null }[]>(sql`
      SELECT il.po_no, pl.lg_order_id, coalesce(il.rm_received_kg, il.rm_order_kg)::float AS kg
      FROM lg_indent_line il JOIN lg_planning_line pl ON pl.lg_row_id = il.planning_lg_row_id WHERE il.po_no IS NOT NULL AND pl.lg_order_id IS NOT NULL`), [], 'Legacy indents (lg_indent_line)', notes),
    prisma.$queryRaw<{ order_ref: string; order_id: number; kg: number | null }[]>(sql`
      SELECT l.order_ref, ri.order_id, l.wt_kg::float AS kg FROM rm_indent_lines l JOIN rm_indents ri ON ri.id = l.indent_id WHERE l.order_ref IS NOT NULL`),
    q(prisma.$queryRaw<{ d: Date; voucher_no: string | null; party_name: string | null; challan_no: string | null; order_ref: string | null; process: string | null; item_name: string | null; amount: number | null }[]>(sql`
      SELECT voucher_date AS d, voucher_no, party_name, challan_no, order_ref, process, item_name, amount::float AS amount FROM tl_jobwork WHERE voucher_date BETWEEN ${dFrom} AND ${dTo}`), [], 'Tally T06 job work', notes),
    prisma.accContractorBill.findMany({ where: { deletedAt: null, wageMonth: { gte: dFrom, lte: dTo } }, select: { id: true, wageMonth: true, amount: true } }),
  ]);
  // Our PO no. -> orders (kg weights) from the legacy and app indent lines.
  const poOrders = new Map<string, Map<string, number>>();
  const putPo = (po: string | null, k: string | null | undefined, kg: number | null) => {
    const r = refKey(po);
    if (r.length < 3 || !k) return;
    const m = poOrders.get(r) ?? new Map<string, number>();
    m.set(k, (m.get(k) ?? 0) + (kg ?? 0));
    poOrders.set(r, m);
  };
  for (const l of lgInd) putPo(l.po_no, l.lg_order_id ? lgKey.get(l.lg_order_id) : null, l.kg);
  for (const l of appInd) putPo(l.order_ref, `A${l.order_id}`, l.kg);

  for (const p of pur) {
    const amt = p.amount ?? 0;
    if (!amt) continue;
    const steelKg = isRmItem(p.item_name) ? kgOfQty(p.qty, p.uom) : null;
    const steel = steelKg !== null;
    const head = purchaseHead(p.item_name, steel);
    const x = mm(month(p.d));
    if (steel) {
      x.steelBuyKg += steelKg;
      x.steelBuyRs += amt;
    } else if (head === 'ZINC_GALV') x.zincGalvRs += amt;
    else x.consumableRs += amt;
    const orders = head === 'STEEL' ? poOrders.get(refKey(p.order_ref)) : undefined;
    const base = { date: ymd(p.d), kind: 'COST' as const, head, source: 'Tally T05 purchase', voucher: p.voucher_no, party: p.party_name, item: p.item_name, ref: p.order_ref, voucherAmount: amt };
    if (orders?.size) {
      for (const [k, v] of splitBy(amt, orders)) {
        addDirect(k, head, v);
        if (k === ledgerFor) ledger.push({ ...base, amount: v, share: amt ? v / amt : 0, how: 'DIRECT', basis: `Our PO ${p.order_ref}: ${pct(amt ? v / amt : 0)} of that PO's indent kg` });
      }
    } else {
      addPool(month(p.d), head, amt);
      if (ledgerFor) poolItems.push({ month: month(p.d), e: base });
    }
  }
  for (const j of jobs) {
    const amt = j.amount ?? 0;
    if (!amt) continue;
    const head = jobHead(j.process, j.item_name);
    if (head === 'ZINC_GALV') mm(month(j.d)).zincGalvRs += amt;
    else mm(month(j.d)).jobWorkRs += amt;
    const orders = j.challan_no ? challanOrders.get(challanKey(j.challan_no)) : undefined;
    const k = orders?.size ? null : byRef(j.order_ref);
    const base = { date: ymd(j.d), kind: 'COST' as const, head, source: 'Tally T06 job work', voucher: j.voucher_no, party: j.party_name, item: [j.process, j.item_name].filter(Boolean).join(' · ') || null, ref: j.challan_no ?? j.order_ref, voucherAmount: amt };
    if (orders?.size) {
      for (const [o, v] of splitBy(amt, orders)) {
        addDirect(o, head, v);
        if (o === ledgerFor) ledger.push({ ...base, amount: v, share: amt ? v / amt : 0, how: 'DIRECT', basis: `Challan ${j.challan_no}: ${pct(amt ? v / amt : 0)} of the challan kg` });
      }
    } else if (k) {
      addDirect(k, head, amt);
      if (k === ledgerFor) ledger.push({ ...base, amount: amt, share: 1, how: 'DIRECT', basis: `Order ref ${j.order_ref}` });
    } else {
      addPool(month(j.d), head, amt);
      if (ledgerFor) poolItems.push({ month: month(j.d), e: base });
    }
  }
  for (const b of bills) {
    addPool(month(b.wageMonth), 'LABOUR', b.amount.toNumber());
    if (ledgerFor) poolItems.push({ month: month(b.wageMonth), e: { date: ymd(b.wageMonth), kind: 'COST', head: 'LABOUR', source: 'Contractor bill (wage month)', voucher: `#${b.id}`, party: null, item: null, ref: null, voucherAmount: b.amount.toNumber() } });
    mm(month(b.wageMonth)).labourRs += b.amount.toNumber();
  }
  // Scrap sales + steel stock (Tally T13 month end, steel items) for the stock movement.
  const [scrap, stock] = await Promise.all([
    q(prisma.$queryRaw<{ d: Date; qty: number | null; uom: string | null; kg: number | null; amt: number | null }[]>(sql`
      SELECT voucher_date AS d, qty::float AS qty, uom, weight_kg::float AS kg, amount::float AS amt FROM tl_scrap_sales WHERE voucher_date BETWEEN ${dFrom} AND ${dTo}`), [], 'Tally scrap sales', notes),
    q(prisma.$queryRaw<{ d: Date; item_name: string; opening: number | null; closing: number | null; closing_kg: number | null; uom: string | null }[]>(sql`
      SELECT as_on_date AS d, item_name, opening_qty::float AS opening, closing_qty::float AS closing, closing_weight_kg::float AS closing_kg, uom FROM tl_stock WHERE as_on_date <= ${dTo}`), [], 'Tally T13 stock', notes),
  ]);
  for (const s of scrap) {
    const x = mm(month(s.d));
    x.scrapRs += s.amt ?? 0;
    x.scrapKg += s.kg ?? kgOfQty(s.qty, s.uom) ?? 0;
  }
  const rmStock = stock.filter((s) => isRmItem(s.item_name));
  const stockBy = new Map<string, typeof rmStock>();
  for (const s of rmStock) stockBy.set(ymd(s.d)!, [...(stockBy.get(ymd(s.d)!) ?? []), s]);
  const sDates = [...stockBy.keys()].sort();
  const kgAt = (rows: typeof rmStock, f: 'opening' | 'closing') => rows.reduce((t, s) => t + ((f === 'closing' ? (s.closing_kg ?? kgOfQty(s.closing, s.uom)) : kgOfQty(s.opening, s.uom)) ?? 0), 0);
  for (const m of mg.keys()) {
    const d = sDates.filter((x) => x.slice(0, 7) === m).pop();
    if (d) mm(m).closingKg = kgAt(stockBy.get(d)!, 'closing');
  }
  const before = sDates.filter((x) => x < from).pop();
  const firstIn = sDates.find((x) => x.slice(0, 7) === from.slice(0, 7));
  const openingKg = before ? kgAt(stockBy.get(before)!, 'closing') : firstIn ? kgAt(stockBy.get(firstIn)!, 'opening') : null;
  if (!rmStock.length) notes.push('Tally T13 stock: no steel items loaded – stock movement shows purchases only.');
  const mgmt = managementMonths(openingKg, [...mg.values()]);

  const alloc = allocatePeriods(pools, output);
  if (ledgerFor) {
    // Month pools -> this order's share of the lots going out (cost of a month with no lot out rides to the next one).
    const targets = poolTargets([...pools.keys()], output);
    for (const it of poolItems) {
      const t = targets.get(it.month) ?? null;
      const sh = lotShare(output, t, ledgerFor);
      if (!sh) continue;
      const carried = t !== it.month ? `${it.month} had no lot out – carried to ${t}; ` : '';
      ledger.push({ ...it.e, amount: r2(it.e.voucherAmount * sh.share), share: sh.share, how: 'LOT', basis: `${carried}lots out ${t}: ${Math.round(sh.kg).toLocaleString('en-IN')} of ${Math.round(sh.total).toLocaleString('en-IN')} kg (${pct(sh.share)})` });
    }
    ledger.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    // Gaps of this order: data that does not match at some level (nothing is entered here – fix at the source).
    const sOut = outKg.get(ledgerFor) ?? 0;
    const sSale = sales.get(ledgerFor) ?? 0;
    if (sOut > 0 && !sSale) gaps.push(`Lots went out (${(sOut / 1000).toFixed(1)} MT) but no Tally sale is mapped to this order – map it on Accounts → Order Cost Mapping.`);
    if (sSale && sOut <= 0) gaps.push('Sales mapped but no GI-out / dispatch kg in the period – month costs (zinc, consumables, labour) cannot reach this order.');
    const purRefs = new Set(pur.map((p) => refKey(p.order_ref)).filter(Boolean));
    const myPos = [...poOrders.entries()].filter(([, m]) => m.has(ledgerFor)).map(([po]) => po);
    const missingPo = myPos.filter((po) => !purRefs.has(po));
    if (missingPo.length) gaps.push(`Our PO no(s). on this order's indents not found in Tally T05 purchases of the period: ${missingPo.slice(0, 15).join(', ')}${missingPo.length > 15 ? ' …' : ''} (bill not booked, booked without our PO no., or outside the period).`);
    if (sSale && !direct.get(ledgerFor)?.STEEL) gaps.push('No steel purchase tied to this order by our PO no. – its steel cost is only a month share.');
    const jobKeys = new Set(jobs.map((j) => challanKey(j.challan_no)).filter(Boolean));
    const noBill = [...challanOrders.entries()].filter(([c, m]) => m.has(ledgerFor) && !jobKeys.has(c)).map(([c]) => c);
    if (noBill.length) gaps.push(`GI-out challan(s) of this order with no job-work bill in Tally T06: ${noBill.slice(0, 15).join(', ')}${noBill.length > 15 ? ' …' : ''}.`);
  }
  const keys = new Set<string>([...sales.keys(), ...direct.keys(), ...alloc.byOrder.keys()]);
  const rows = [...keys]
    .map((k) => ({ ...orderPnl({ key: k, sales: sales.get(k) ?? 0, direct: direct.get(k) ?? {}, allocated: alloc.byOrder.get(k) ?? {}, overheadKg: 0, outKg: Math.round(outKg.get(k) ?? 0) }, null), info: info.get(k) ?? { key: k, orderId: null, lgOrderId: null, poNo: k, poDate: null, client: null, project: null, state: null } }))
    .sort((a, b) => b.sales - a.sales || b.totalCost - a.totalCost);
  const sum = (f: (r: (typeof rows)[number]) => number) => r2(rows.reduce((a, r) => a + f(r), 0));
  const directSum = sum((r) => Object.values(r.direct).reduce((a, b) => a + (b ?? 0), 0));
  const cost = sum((r) => r.totalCost);
  const months = [...new Set([...pools.keys(), ...output.keys()])].sort();
  if (!tlSales.length) notes.push('No Tally sales in the period – load T01 first.');
  notes.push('Fixed overheads not in the loaded Tally reports (salaries, power, rent, admin – the Tally P&L is never loaded) are not included: EBITDA and order profit here are before those overheads.');
  return {
    from,
    to,
    rows,
    totals: { sales: sum((r) => r.sales), cost, profit: r2(sum((r) => r.sales) - cost), directCost: directSum, allocatedCost: r2(cost - directSum) },
    unmatchedSales: unmatched,
    carried: alloc.carried,
    unallocated: alloc.unallocated,
    mgmt,
    fy: fyTotals(mgmt),
    ...(ledgerFor ? { ledger, gaps } : {}),
    poolByMonth: months.map((m) => ({ month: m, pool: r2(Object.values(pools.get(m) ?? {}).reduce((a, b) => a + (b ?? 0), 0)), outKg: Math.round([...(output.get(m)?.values() ?? [])].reduce((a, b) => a + b, 0)) })),
    notes,
  };
}
