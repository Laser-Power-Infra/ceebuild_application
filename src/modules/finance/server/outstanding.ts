import 'server-only';
import { prisma } from '@/lib/prisma';
import { ageing, bucketOf, daysBetween, dueDateOf, overdueDays, payableGroup, PAYABLE_GROUPS, PAYABLE_GROUP_LABEL, DEFAULT_TERMS_DAYS, addDaysYmd } from '@/lib/finance/ageing';
import { normRef, r2 } from '@/lib/finance/profit';
import { resolveVendorByName } from '@/modules/vendor/server/master';
import type { PayableRow, PayablesSummary, ReceivableRow, ReceivablesSummary } from '../types';
import { matchContext, tallyHref } from './tally';

// Receivables (Tally T10) and payables (Tally T11) – latest as-on snapshot (Puja 01-12-2026).
// Exported for the home cockpit: getReceivablesSummary() / getPayablesSummary().

const today = () => new Date().toISOString().slice(0, 10);
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const num = (d: { toNumber(): number } | null | undefined) => (d ? d.toNumber() : null);
const EMPTY_AGEING = { total: 0, overdue: 0, dueSoon: 0, buckets: { '0-30': 0, '31-60': 0, '61-90': 0, '>90': 0 } };

export async function getReceivablesSummary(asOf = today()): Promise<ReceivablesSummary> {
  const latest = await prisma.tlReceivable.aggregate({ _max: { asOnDate: true } });
  const asOn = latest._max.asOnDate;
  if (!asOn) return { loaded: false, note: 'Tally T10 not loaded', asOnDate: null, ageing: EMPTY_AGEING, rows: [], byClient: [], byOrder: [] };
  const [rows, ctx, sales, appRetention] = await Promise.all([
    prisma.tlReceivable.findMany({ where: { asOnDate: asOn }, orderBy: [{ partyName: 'asc' }, { billDate: 'asc' }] }),
    matchContext(),
    prisma.tlSales.findMany({ select: { voucherNo: true, orderRef: true } }),
    prisma.collection.groupBy({ by: ['invoiceId'], _sum: { retention: true }, where: { retention: { not: null }, invoiceId: { not: null } } }),
  ]);
  const invoices = await prisma.invoice.findMany({ where: { id: { in: appRetention.map((r) => r.invoiceId!).filter(Boolean) } }, select: { id: true, invoiceNo: true } });
  const retentionByInv = new Map(invoices.map((i) => [normRef(i.invoiceNo), num(appRetention.find((r) => r.invoiceId === i.id)?._sum.retention) ?? 0]));
  const salesOrder = new Map<string, number>();
  for (const s of sales) {
    const o = ctx.poOrder(s.orderRef);
    if (o && s.voucherNo) salesOrder.set(normRef(s.voucherNo), o);
  }
  const orderById = new Map(ctx.orders.map((o) => [o.id, o]));
  const out: ReceivableRow[] = rows
    .filter((r) => (num(r.pendingAmount) ?? 0) !== 0)
    .map((r) => {
      const orderId = ctx.linkMap.get(`tl_receivables|${String(r.id)}`)?.[0]?.orderId ?? salesOrder.get(normRef(r.billRef)) ?? ctx.invoiceOrder.get(normRef(r.billRef)) ?? ctx.poOrder(r.orderRef) ?? null;
      const o = orderId ? orderById.get(orderId) : undefined;
      const billDate = ymd(r.billDate);
      const due = dueDateOf({ billDate, dueDate: ymd(r.dueDate), creditDays: r.creditDays ?? o?.creditDays ?? DEFAULT_TERMS_DAYS });
      const amount = Math.abs(num(r.pendingAmount) ?? 0);
      return {
        id: String(r.id),
        party: r.partyName,
        billRef: r.billRef,
        billDate,
        dueDate: due,
        amount,
        overdueDays: overdueDays(due, asOf),
        bucket: bucketOf(billDate ? daysBetween(billDate, asOf) : 9999),
        orderId,
        poNumber: o?.poNumber ?? null,
        href: tallyHref('tl_receivables', r.id),
        retention: num(r.retentionAmount) ?? retentionByInv.get(normRef(r.billRef)) ?? null,
        // Expected collection: the due date, or today when already overdue.
        expectedCollection: due ? (due < asOf ? asOf : due) : null,
      };
    });
  const byClient = new Map<string, { client: string; amount: number; overdue: number; retention: number; bills: number }>();
  const byOrder = new Map<string, { orderId: number | null; poNumber: string | null; client: string; amount: number; overdue: number }>();
  for (const r of out) {
    const c = byClient.get(r.party) ?? { client: r.party, amount: 0, overdue: 0, retention: 0, bills: 0 };
    c.amount += r.amount;
    c.overdue += r.overdueDays > 0 ? r.amount : 0;
    c.retention += r.retention ?? 0;
    c.bills += 1;
    byClient.set(r.party, c);
    const k = r.orderId ? `o${r.orderId}` : `p${r.party}`;
    const g = byOrder.get(k) ?? { orderId: r.orderId, poNumber: r.poNumber ?? '(order not matched)', client: r.party, amount: 0, overdue: 0 };
    g.amount += r.amount;
    g.overdue += r.overdueDays > 0 ? r.amount : 0;
    byOrder.set(k, g);
  }
  const fix = <T extends { amount: number; overdue: number }>(x: T) => ({ ...x, amount: r2(x.amount), overdue: r2(x.overdue) });
  return {
    loaded: true,
    note: null,
    asOnDate: ymd(asOn),
    ageing: ageing(out.map((r) => ({ amount: r.amount, billDate: r.billDate, dueDate: r.dueDate })), asOf),
    rows: out.sort((a, b) => b.overdueDays - a.overdueDays || b.amount - a.amount),
    byClient: [...byClient.values()].map((x) => ({ ...fix(x), retention: r2(x.retention) })).sort((a, b) => b.amount - a.amount),
    byOrder: [...byOrder.values()].map(fix).sort((a, b) => b.amount - a.amount),
  };
}

export async function getPayablesSummary(asOf = today()): Promise<PayablesSummary> {
  const latest = await prisma.tlPayable.aggregate({ _max: { asOnDate: true } });
  const asOn = latest._max.asOnDate;
  if (!asOn) return { loaded: false, note: 'Tally T11 not loaded', asOnDate: null, ageing: EMPTY_AGEING, rows: [], byGroup: [], next7: [] };
  const [rows, ctx, purchases] = await Promise.all([
    prisma.tlPayable.findMany({ where: { asOnDate: asOn }, orderBy: [{ partyName: 'asc' }, { billDate: 'asc' }] }),
    matchContext(),
    prisma.tlPurchase.findMany({ where: { OR: [{ supplierInvoiceNo: { not: null } }, { voucherNo: { not: null } }] }, select: { supplierInvoiceNo: true, voucherNo: true, orderRef: true, partyName: true } }),
  ]);
  // bill -> our PO ref to the supplier (T05) -> order (indent "Ordered to" ref or client PO)
  const billRef = new Map<string, string | null>();
  for (const p of purchases) {
    if (p.supplierInvoiceNo) billRef.set(normRef(p.supplierInvoiceNo), p.orderRef);
    if (p.voucherNo) billRef.set(normRef(p.voucherNo), p.orderRef);
  }
  const orderById = new Map(ctx.orders.map((o) => [o.id, o]));
  const types = new Map<string, string[]>();
  for (const name of new Set(rows.map((r) => r.partyName))) {
    const id = await resolveVendorByName(prisma, name);
    const v = id ? await prisma.partyMaster.findUnique({ where: { id }, select: { vendorTypes: true } }) : null;
    types.set(name, v?.vendorTypes ?? []);
  }
  const out: PayableRow[] = rows
    .filter((r) => (num(r.pendingAmount) ?? 0) !== 0)
    .map((r) => {
      const supplierPoRef = r.orderRef ?? billRef.get(normRef(r.billRef)) ?? null;
      const byIndent = ctx.indentRef.get(normRef(supplierPoRef));
      const orderId = ctx.linkMap.get(`tl_payables|${String(r.id)}`)?.[0]?.orderId ?? (byIndent && byIndent.size === 1 ? [...byIndent.keys()][0] : null) ?? ctx.poOrder(supplierPoRef) ?? null;
      const billDate = ymd(r.billDate);
      const due = dueDateOf({ billDate, dueDate: ymd(r.dueDate), creditDays: r.creditDays }, 0);
      const amount = Math.abs(num(r.pendingAmount) ?? 0);
      return {
        id: String(r.id),
        party: r.partyName,
        billRef: r.billRef,
        billDate,
        dueDate: due,
        amount,
        overdueDays: overdueDays(due, asOf),
        bucket: bucketOf(billDate ? daysBetween(billDate, asOf) : 9999),
        orderId,
        poNumber: orderId ? (orderById.get(orderId)?.poNumber ?? null) : byIndent && byIndent.size > 1 ? `${byIndent.size} orders` : null,
        href: tallyHref('tl_payables', r.id),
        group: payableGroup(types.get(r.partyName) ?? [], r.ledgerGroup, r.partyName),
        supplierPoRef,
      };
    });
  const end = addDaysYmd(asOf, 7);
  return {
    loaded: true,
    note: null,
    asOnDate: ymd(asOn),
    ageing: ageing(out.map((r) => ({ amount: r.amount, billDate: r.billDate, dueDate: r.dueDate })), asOf),
    rows: out.sort((a, b) => b.overdueDays - a.overdueDays || b.amount - a.amount),
    byGroup: PAYABLE_GROUPS.map((g) => {
      const xs = out.filter((r) => r.group === g);
      return { group: g, label: PAYABLE_GROUP_LABEL[g], amount: r2(xs.reduce((a, r) => a + r.amount, 0)), overdue: r2(xs.filter((r) => r.overdueDays > 0).reduce((a, r) => a + r.amount, 0)), bills: xs.length };
    }),
    next7: out.filter((r) => r.dueDate !== null && r.dueDate >= asOf && r.dueDate <= end).sort((a, b) => (a.dueDate! < b.dueDate! ? -1 : 1)),
  };
}
