import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { normRef } from '@/lib/finance/profit';
import { coverageOf, type CoverageNote } from '@/lib/finance/tallyCoverage';
import { ewayStatus, pickEwayNo, type EwayRow } from '@/lib/finance/ewayField';
import { tallyStatus } from './tallyImport';

// Tally coverage page + the read-only Tally displays on other screens (02-12-2026 r2). Every query tolerates a
// tl_* table that is not migrated / loaded yet (returns null -> the screen shows "Tally Tnn not loaded").

const sql = Prisma.sql;
const n = (v: Prisma.Decimal | number | bigint | null | undefined) => (v === null || v === undefined ? null : Number(v));
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const safe = <T,>(p: Promise<T>) => p.catch(() => null);

export async function getTallyCoverage() {
  const [status, notes] = await Promise.all([tallyStatus(), safe(prisma.tlReportNote.findMany())]);
  const noteRows: CoverageNote[] = (notes ?? []).map((x) => ({ reportCode: x.reportCode, note: x.note, notUsedInTally: x.notUsedInTally }));
  const rows = status.map((s) => ({ ...s, ...coverageOf(s, noteRows) }));
  return {
    rows,
    allNote: noteRows.find((x) => x.reportCode === 'ALL')?.note ?? null,
    counts: { ok: rows.filter((r) => r.state === 'OK').length, partial: rows.filter((r) => r.state === 'PARTIAL').length, missing: rows.filter((r) => r.state === 'MISSING').length },
  };
}

/** Billed / collected / outstanding per buyer order (Tally T01 sales + T09 receipts + latest T10), like the sync tool's v_order_billing_collection. */
export async function orderBillingCollection() {
  const rows = await safe(
    prisma.$queryRaw<{ order_ref: string; party_name: string | null; invoices: bigint; billed: Prisma.Decimal | null; collected: Prisma.Decimal | null; outstanding: Prisma.Decimal | null; last_invoice: Date | null }[]>(sql`
      WITH s AS (
        SELECT order_ref, party_name, voucher_no, min(voucher_date) AS vdate, sum(voucher_total) AS total
        FROM tl_sales WHERE order_ref IS NOT NULL AND order_ref <> '' GROUP BY order_ref, party_name, voucher_no),
      r AS (SELECT party_name, bill_ref, sum(amount) AS amt FROM tl_receipts WHERE bill_ref IS NOT NULL GROUP BY party_name, bill_ref),
      o AS (SELECT party_name, bill_ref, pending_amount FROM tl_receivables WHERE as_on_date = (SELECT max(as_on_date) FROM tl_receivables))
      SELECT s.order_ref, s.party_name, count(*) AS invoices, sum(s.total) AS billed, sum(coalesce(r.amt, 0)) AS collected,
             sum(coalesce(o.pending_amount, 0)) AS outstanding, max(s.vdate) AS last_invoice
      FROM s LEFT JOIN r ON r.bill_ref = s.voucher_no AND r.party_name IS NOT DISTINCT FROM s.party_name
             LEFT JOIN o ON o.bill_ref = s.voucher_no AND o.party_name IS NOT DISTINCT FROM s.party_name
      GROUP BY s.order_ref, s.party_name ORDER BY max(s.vdate) DESC NULLS LAST LIMIT 500`),
  );
  if (!rows) return null;
  const [orders, asOn] = await Promise.all([
    prisma.order.findMany({ select: { id: true, poNumber: true } }),
    safe(prisma.$queryRaw<{ d: Date | null }[]>(sql`SELECT max(as_on_date) AS d FROM tl_receivables`)),
  ]);
  const byPo = new Map(orders.map((o) => [normRef(o.poNumber), o]));
  return {
    receivablesAsOn: ymd(asOn?.[0]?.d ?? null),
    rows: rows.map((r) => {
      const o = byPo.get(normRef(r.order_ref)) ?? null;
      return { orderRef: r.order_ref, party: r.party_name, orderId: o?.id ?? null, invoices: Number(r.invoices), billed: n(r.billed), collected: n(r.collected), outstanding: n(r.outstanding), lastInvoice: ymd(r.last_invoice) };
    }),
  };
}

/** Open Tally purchase orders (T02O, latest as-on date, pending qty > 0). */
export async function tallyPoOutstanding(limit = 300) {
  const rows = await safe(
    prisma.$queryRaw<{ as_on_date: Date; order_no: string; order_date: Date | null; party_name: string; item_name: string; uom: string | null; rate: Prisma.Decimal | null; due_date: Date | null; ordered_qty: Prisma.Decimal | null; received_qty: Prisma.Decimal | null; pending_qty: Prisma.Decimal | null }[]>(sql`
      SELECT * FROM tl_po_outstanding WHERE as_on_date = (SELECT max(as_on_date) FROM tl_po_outstanding) AND coalesce(pending_qty, 0) > 0
      ORDER BY order_date NULLS LAST, order_no, item_name LIMIT ${limit}`),
  );
  if (!rows) return null;
  return {
    asOn: ymd(rows[0]?.as_on_date ?? null),
    rows: rows.map((r) => ({ orderNo: r.order_no, orderDate: ymd(r.order_date), party: r.party_name, item: r.item_name, uom: r.uom, rate: n(r.rate), dueDate: ymd(r.due_date), ordered: n(r.ordered_qty), received: n(r.received_qty), pending: n(r.pending_qty) })),
  };
}

/** Tally book stock (T13, latest as-on date): items with a non-zero closing qty, optional search. Qty only, no value. */
export async function tallyStockSummary(q = '') {
  const like = `%${q.trim()}%`;
  const rows = await safe(
    prisma.$queryRaw<{ as_on_date: Date; godown: string; stock_group: string | null; item_name: string; opening_qty: Prisma.Decimal | null; inward_qty: Prisma.Decimal | null; outward_qty: Prisma.Decimal | null; closing_qty: Prisma.Decimal | null; uom: string | null; closing_weight_kg: Prisma.Decimal | null }[]>(sql`
      SELECT * FROM tl_stock WHERE as_on_date = (SELECT max(as_on_date) FROM tl_stock) AND coalesce(closing_qty, 0) <> 0
        AND (item_name ILIKE ${like} OR coalesce(stock_group, '') ILIKE ${like})
      ORDER BY stock_group NULLS LAST, item_name LIMIT 1000`),
  );
  if (!rows) return null;
  return {
    asOn: ymd(rows[0]?.as_on_date ?? null),
    rows: rows.map((r) => ({ godown: r.godown, group: r.stock_group, item: r.item_name, opening: n(r.opening_qty), inward: n(r.inward_qty), outward: n(r.outward_qty), closing: n(r.closing_qty), uom: r.uom, closingKg: n(r.closing_weight_kg) })),
  };
}

/** Tally e-way bills / e-invoices (T18) – latest 100, plus sales invoices (T01) with no e-way bill no. / no IRN. */
export async function tallyEway(limit = 100) {
  const rows = await safe(
    prisma.$queryRaw<{ voucher_no: string | null; voucher_date: Date; party_name: string | null; eway_bill_no: string | null; eway_bill_date: Date | null; vehicle_no: string | null; transporter: string | null; distance_km: Prisma.Decimal | null; irn: string | null; ack_no: string | null; raw: unknown }[]>(sql`
      SELECT voucher_no, voucher_date, party_name, eway_bill_no, eway_bill_date, vehicle_no, transporter, distance_km, irn, ack_no, raw
      FROM tl_eway ORDER BY voucher_date DESC, voucher_no DESC LIMIT ${limit}`),
  );
  if (!rows) return null;
  const [c] =
    (await safe(
      prisma.$queryRaw<{ invoices: bigint; no_irn: bigint }[]>(sql`
        SELECT count(DISTINCT s.guid) AS invoices,
               count(DISTINCT s.guid) FILTER (WHERE NOT EXISTS (SELECT 1 FROM tl_eway e WHERE e.guid = s.guid AND coalesce(e.irn, '') <> '')) AS no_irn
        FROM tl_sales s`),
    )) ?? [];
  // Fix 15 (06-12-2026): e-way no. by any Tally name (column, else the raw row's UDF / EWAYBILLDETAILS fields, else
  // the sales voucher's own raw e-way fields); "not loaded" (field never read) kept apart from "missing".
  const [inv, ew] = await Promise.all([
    safe(prisma.$queryRaw<{ guid: string; voucher_no: string | null; raw: unknown }[]>(sql`SELECT DISTINCT ON (guid) guid, voucher_no, raw FROM tl_sales ORDER BY guid, line_no`)),
    safe(prisma.$queryRaw<{ guid: string; voucher_no: string | null; eway_bill_no: string | null; raw: unknown }[]>(sql`SELECT guid, voucher_no, eway_bill_no, raw FROM tl_eway`)),
  ]);
  const ewRows: EwayRow[] = (ew ?? []).map((e) => ({ guid: e.guid, voucherNo: e.voucher_no, ewayNo: e.eway_bill_no || pickEwayNo(e.raw) }));
  // An e-way no. carried on the sales voucher itself counts as a T18 row of that invoice.
  for (const s of inv ?? []) {
    const no = pickEwayNo(s.raw);
    if (no) ewRows.push({ guid: s.guid, voucherNo: s.voucher_no, ewayNo: no });
  }
  const st = inv ? ewayStatus(inv.map((s) => ({ guid: s.guid, voucherNo: s.voucher_no })), ewRows) : null;
  return {
    invoices: c ? Number(c.invoices) : null,
    /** Loaded and empty only – never counted while the e-way field is not read from Tally. */
    noEway: st ? st.missing : null,
    ewayNotLoaded: st ? st.notLoaded : null,
    ewayFieldLoaded: st ? st.fieldLoaded : null,
    noIrn: c ? Number(c.no_irn) : null,
    rows: rows.map((r) => ({ invoiceNo: r.voucher_no, date: ymd(r.voucher_date), party: r.party_name, ewayNo: r.eway_bill_no || pickEwayNo(r.raw), ewayDate: ymd(r.eway_bill_date), vehicle: r.vehicle_no, transporter: r.transporter, km: n(r.distance_km), irn: r.irn, ackNo: r.ack_no })),
  };
}
