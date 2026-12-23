import 'server-only';
import { cache } from 'react';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { isLabourLine, tradingTest } from '@/lib/orders/trading';
import { normRef, purchaseHead, refMatches, weightedAvgRate, type PurchaseHead } from '@/lib/finance/profit';
import { orderRefKeys } from '@/lib/finance/salesOrderMatch';
import { poNoKey } from '@/lib/orders/poNumber';
import type { DrillItem } from '../types';
import { REAL_RECEIPT_LINE } from '@/lib/finance/tally';

// Tally rows matched to orders (finance module). Everything is read once per request and matched in
// memory: a manual link (tl_order_links) wins; else
//   T01 sales      order ref ~ PO no., or voucher no. = an app invoice no.
//   T09 receipts   bill ref = a T01 voucher / app invoice of the order, or order ref ~ PO no.
//   T05 purchase   order ref = an indent line's "Ordered to" ref (shared refs split by indent kg), or ~ PO no.
//   T06 job work   challan no. = a galv challan of the order, or order ref ~ PO no.
//   T14 stock jnl  issues (OUT) with order ref ~ PO no.; valued at the weighted-average T05 rate of the item.

const dec = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
export const tallyHref = (table: string, id: bigint | number) => `/finance/tally?table=${table}&id=${String(id)}`;

export interface Alloc {
  orderId: number;
  share: number;
}
export interface OrderTally {
  sales: DrillItem[];
  receipts: DrillItem[];
  purchase: (DrillItem & { head: PurchaseHead })[];
  jobwork: DrillItem[];
  stock: DrillItem[];
}

export async function tallyLoaded(): Promise<Record<string, boolean>> {
  const [rows] = await prisma.$queryRaw<Record<string, boolean>[]>(Prisma.sql`SELECT
    EXISTS (SELECT 1 FROM tl_sales) AS "T01", EXISTS (SELECT 1 FROM tl_purchase) AS "T05", EXISTS (SELECT 1 FROM tl_jobwork) AS "T06",
    EXISTS (SELECT 1 FROM tl_receipts) AS "T09", EXISTS (SELECT 1 FROM tl_receivables) AS "T10", EXISTS (SELECT 1 FROM tl_payables) AS "T11",
    EXISTS (SELECT 1 FROM tl_stock_journal) AS "T14"`);
  return rows;
}

/** Match context: orders, app invoices, indent "Ordered to" refs, galv challans and manual links (always read again). */
export async function matchContextFresh() {
  const [orders, invoices, indentLines, challans, links, aliases] = await Promise.all([
    prisma.order.findMany({ where: { orderType: { not: 'REWORK' } }, select: { id: true, poNumber: true, client: true, project: true, endClient: true, creditDays: true, docket: { select: { partyName: true } } } }),
    prisma.invoice.findMany({ select: { invoiceNo: true, orderId: true } }),
    prisma.rmIndentLine.findMany({ where: { orderRef: { not: null }, indent: { status: { not: 'CANCELLED' } } }, select: { orderRef: true, wtKg: true, indent: { select: { orderId: true } } } }),
    prisma.galvChallan.findMany({ select: { challanNo: true, orderId: true } }),
    prisma.tlOrderLink.findMany(),
    // Tally order refs saved on orders by the sales <-> order mapping (migration 20261208180000_sales_order_map).
    prisma.$queryRaw<{ alias_key: string; order_id: number }[]>(Prisma.sql`SELECT alias_key, order_id FROM order_ref_aliases`).catch(() => []),
  ]);
  const isTrading = tradingTest((await prisma.accSetting.findUnique({ where: { key: 'TRADING_PARTIES' } }).catch(() => null))?.textValue);
  /** Orders bought outside and supplied (KGN): no job-work / labour cost by a rule. */
  const trading = new Set(orders.filter((o) => isTrading(o.client, o.docket?.partyName, o.endClient, o.project)).map((o) => o.id));
  const aliasOrder = new Map(aliases.map((a) => [a.alias_key, Number(a.order_id)]));
  const invoiceOrder = new Map(invoices.map((i) => [normRef(i.invoiceNo), i.orderId]));
  const indentRef = new Map<string, Map<number, number>>();
  for (const l of indentLines) {
    const k = normRef(l.orderRef);
    if (!k) continue;
    const m = indentRef.get(k) ?? new Map<number, number>();
    m.set(l.indent.orderId, (m.get(l.indent.orderId) ?? 0) + (dec(l.wtKg) ?? 0));
    indentRef.set(k, m);
  }
  const challanOrder = new Map<string, number>();
  for (const c of challans) if (normRef(c.challanNo)) challanOrder.set(normRef(c.challanNo), c.orderId);
  const linkMap = new Map<string, Alloc[]>();
  for (const l of links) {
    const k = `${l.tlTable}|${String(l.tlRowId)}`;
    linkMap.set(k, [...(linkMap.get(k) ?? []), { orderId: l.orderId, share: l.share.toNumber() }]);
  }
  // First order wins on equal keys, as before; keys are worked out once, and a ref seen again is not matched again
  // (thousands of Tally rows quote the same few PO nos.; Puja 23-12-2026, order page 25-50 s).
  const byNorm = new Map<string, number>();
  const byKey = new Map<string, number>();
  for (const o of orders) {
    const a = normRef(o.poNumber);
    const b = poNoKey(o.poNumber);
    if (!byNorm.has(a)) byNorm.set(a, o.id);
    if (b && !byKey.has(b)) byKey.set(b, o.id);
  }
  const seen = new Map<string, number | null>();
  const poOrder = (ref: string | null | undefined): number | null => {
    if (!ref) return null;
    const hit = seen.get(ref);
    if (hit !== undefined) return hit;
    const id = poOrderOf(ref);
    seen.set(ref, id);
    return id;
  };
  const poOrderOf = (ref: string): number | null => {
    const n = normRef(ref);
    if (!n) return null;
    // "PO NO-PF25Y-00267" = PF25Y-00267: the PO label is not part of the number (poNoKey, Puja 06-12-2026).
    const pk = poNoKey(ref);
    const exact = byNorm.get(n) ?? (pk ? byKey.get(pk) : undefined);
    if (exact !== undefined) return exact;
    for (const k of orderRefKeys(ref)) {
      const a = aliasOrder.get(k);
      if (a) return a;
    }
    const contains = orders.filter((o) => refMatches(ref, o.poNumber));
    return contains.length === 1 ? contains[0].id : null;
  };
  return { orders, invoiceOrder, indentRef, challanOrder, linkMap, poOrder, trading };
}
export type MatchContext = Awaited<ReturnType<typeof matchContextFresh>>;
/** One read per page: profit, receivables and payables of the same request share it. */
export const matchContext = cache(matchContextFresh);

const one = (orderId: number | null | undefined): Alloc[] => (orderId ? [{ orderId, share: 1 }] : []);

/** All Tally voucher rows allocated to orders (only rows that match an order). */
export const allocateTally = cache(async (ctx: MatchContext): Promise<Map<number, OrderTally>> => {
  const [sales, notes, receipts, purchase, jobwork, stock] = await Promise.all([
    prisma.tlSales.findMany({ omit: { raw: true }, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }] }),
    prisma.tlDrCrNotes.findMany({ omit: { raw: true }, where: { againstRef: { not: null } }, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }] }),
    prisma.tlReceipt.findMany({ omit: { raw: true }, where: REAL_RECEIPT_LINE, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }] }),
    prisma.tlPurchase.findMany({ omit: { raw: true }, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }] }),
    prisma.tlJobwork.findMany({ omit: { raw: true }, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }] }),
    prisma.tlStockJournal.findMany({ omit: { raw: true }, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }] }),
  ]);
  const out = new Map<number, OrderTally>();
  const bucket = (id: number) => {
    let b = out.get(id);
    if (!b) out.set(id, (b = { sales: [], receipts: [], purchase: [], jobwork: [], stock: [] }));
    return b;
  };
  const linked = (table: string, id: bigint) => ctx.linkMap.get(`${table}|${String(id)}`);

  // T01 sales: also note which voucher numbers belong to which order (for receipts / receivables).
  const salesVoucherOrder = new Map<string, number>();
  const voucherAllocs = new Map<string, Alloc[]>();
  for (const s of sales) {
    const a = linked('tl_sales', s.id) ?? one(ctx.poOrder(s.orderRef) ?? ctx.invoiceOrder.get(normRef(s.voucherNo)) ?? null);
    const amount = dec(s.taxableValue) ?? (dec(s.qty) !== null && dec(s.rate) !== null ? dec(s.qty)! * dec(s.rate)! : 0);
    if (s.voucherNo && a.length && !/credit/i.test(s.voucherType ?? '')) voucherAllocs.set(normRef(s.voucherNo), a);
    for (const x of a) {
      if (s.voucherNo) salesVoucherOrder.set(normRef(s.voucherNo), x.orderId);
      bucket(x.orderId).sales.push({ date: ymd(s.voucherDate)!, ref: `Sales ${s.voucherNo ?? s.guid}${s.itemName ? ` – ${s.itemName}` : ''}`, party: s.partyName, amount: amount * x.share, kg: dec(s.qty), note: null, href: tallyHref('tl_sales', s.id), source: 'Tally T01' });
    }
  }
  // T04 credit notes against a mapped invoice reduce the billing of its order (Puja 23-12-2026, UA25Y-00013).
  for (const c of notes) {
    if (!/credit/i.test(c.noteType ?? c.voucherType ?? '')) continue;
    for (const x of voucherAllocs.get(normRef(c.againstRef)) ?? [])
      bucket(x.orderId).sales.push({ date: ymd(c.voucherDate)!, ref: `Credit note ${c.voucherNo ?? c.guid} agst ${c.againstRef}${c.itemName ? ` – ${c.itemName}` : ''}`, party: c.partyName, amount: -Math.abs(dec(c.amount) ?? 0) * x.share, kg: dec(c.qty) === null ? null : -Math.abs(dec(c.qty)!), note: null, href: tallyHref('tl_dr_cr_notes', c.id), source: 'Tally T04' });
  }
  for (const r of receipts) {
    const a = linked('tl_receipts', r.id) ?? one(salesVoucherOrder.get(normRef(r.billRef)) ?? ctx.invoiceOrder.get(normRef(r.billRef)) ?? ctx.poOrder(r.orderRef));
    for (const x of a) bucket(x.orderId).receipts.push({ date: ymd(r.voucherDate)!, ref: `Receipt ${r.voucherNo ?? r.guid}${r.billRef ? ` agst ${r.billRef}` : ''}`, party: r.partyName, amount: (dec(r.amount) ?? 0) * x.share, kg: null, note: null, href: tallyHref('tl_receipts', r.id), source: 'Tally T09' });
  }
  for (const p of purchase) {
    let a = linked('tl_purchase', p.id);
    if (!a) {
      const byIndent = ctx.indentRef.get(normRef(p.orderRef));
      if (byIndent && byIndent.size) {
        const tot = [...byIndent.values()].reduce((s, v) => s + v, 0);
        a = [...byIndent].map(([orderId, kg]) => ({ orderId, share: tot > 0 ? kg / tot : 1 / byIndent.size }));
      } else a = one(ctx.poOrder(p.orderRef));
      if (isLabourLine(p.itemName, p.ledgerName)) a = a.filter((x) => !ctx.trading.has(x.orderId));
    }
    const head = purchaseHead(p);
    for (const x of a)
      bucket(x.orderId).purchase.push({
        head,
        date: ymd(p.voucherDate)!,
        ref: `Purchase ${p.voucherNo ?? p.guid}${p.supplierInvoiceNo ? ` (bill ${p.supplierInvoiceNo})` : ''}${p.itemName ? ` – ${p.itemName}` : p.ledgerName ? ` – ${p.ledgerName}` : ''}`,
        party: p.partyName,
        amount: (dec(p.amount) ?? 0) * x.share,
        kg: dec(p.qty) === null ? null : dec(p.qty)! * x.share,
        note: x.share < 1 ? `${Math.round(x.share * 1000) / 10} % of the line (PO ${p.orderRef} shared by indent kg)` : null,
        href: tallyHref('tl_purchase', p.id),
        source: 'Tally T05',
      });
  }
  for (const j of jobwork) {
    const a = linked('tl_jobwork', j.id) ?? one(ctx.challanOrder.get(normRef(j.challanNo)) ?? ctx.poOrder(j.orderRef)).filter((x) => !ctx.trading.has(x.orderId));
    for (const x of a) bucket(x.orderId).jobwork.push({ date: ymd(j.voucherDate)!, ref: `Job work ${j.voucherNo ?? j.guid}${j.challanNo ? ` (challan ${j.challanNo})` : ''}`, party: j.partyName, amount: (dec(j.amount) ?? 0) * x.share, kg: dec(j.qtyKg), note: j.process, href: tallyHref('tl_jobwork', j.id), source: 'Tally T06' });
  }
  // T14 issues valued at the weighted-average purchase rate of the item up to the issue date.
  const byItem = new Map<string, { date: string; qty: number | null; amount: number | null }[]>();
  for (const p of purchase) {
    const k = String(p.itemName ?? '').toUpperCase().trim();
    if (!k) continue;
    byItem.set(k, [...(byItem.get(k) ?? []), { date: ymd(p.voucherDate)!, qty: dec(p.qty), amount: dec(p.amount) }]);
  }
  for (const s of stock) {
    const isOut = /out|consum|source|issue/i.test(String(s.direction ?? '')) || (dec(s.qty) ?? 0) < 0;
    if (!isOut) continue;
    const a = linked('tl_stock_journal', s.id) ?? one(ctx.poOrder(s.orderRef));
    if (!a.length) continue;
    const qty = Math.abs(dec(s.qty) ?? 0);
    const d = ymd(s.voucherDate)!;
    const wavg = weightedAvgRate((byItem.get(String(s.itemName ?? '').toUpperCase().trim()) ?? []).filter((x) => x.date <= d));
    const amount = wavg !== null ? qty * wavg : Math.abs(dec(s.amount) ?? 0);
    for (const x of a)
      bucket(x.orderId).stock.push({ date: d, ref: `Stock issue ${s.voucherNo ?? s.guid}${s.itemName ? ` – ${s.itemName}` : ''}`, party: null, amount: amount * x.share, kg: qty * x.share, note: wavg !== null ? `weighted average Rs ${Math.round(wavg * 100) / 100}/unit` : 'Tally value (no T05 purchase of the item)', href: tallyHref('tl_stock_journal', s.id), source: 'Tally T14' });
  }
  return out;
});
