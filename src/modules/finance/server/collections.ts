import 'server-only';
import { cache } from 'react';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { collectionsByMonth, isCustomerReceipt, lastMonths, prevMonth } from '@/lib/finance/collections';

// Home / Money "Collected (<month>)" (Puja 06-12-2026, fix list 11): customer receipts from Tally T09, this month and
// last month – one source for the tile and its drill list (src/lib/finance/collections.ts). T09 not loaded = null
// ("–" on the tile), never 0.

const sql = Prisma.sql;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

export interface CollectionLine {
  id: string;
  voucherNo: string | null;
  date: string;
  party: string | null;
  billRef: string | null;
  amount: number;
  /** Receipts-map state (AUTO / LINKED / ON_ACCOUNT / OTHER) or null when not mapped yet. */
  state: string | null;
  orderId: number | null;
}

export interface Collections {
  /** Every T09 line (incl. OTHER, flagged by `state`), newest first. */
  lines: CollectionLine[];
  /** Customer collections per month (yyyy-mm). */
  byMonth: Map<string, number>;
  /** Latest receipt voucher date loaded. */
  asOf: string | null;
}

/** All Tally T09 receipt lines with their receipts-map state; null = T09 not loaded. */
export const customerCollections = cache(async (): Promise<Collections | null> => {
  const n = await prisma.tlReceipt.count().catch(() => 0);
  if (!n) return null;
  // tl_receipt_links comes with migration 20261210150000; without it nothing is marked OTHER yet.
  const hasLinks = await prisma.$queryRaw<{ ok: boolean }[]>(sql`SELECT to_regclass('public.tl_receipt_links') IS NOT NULL AS ok`).then((r) => !!r[0]?.ok).catch(() => false);
  type Row = { id: bigint; voucher_no: string | null; voucher_date: Date; party_name: string | null; bill_ref: string | null; amount: number | null; state: string | null; order_id: number | null };
  const rows = hasLinks
    ? await prisma.$queryRaw<Row[]>(sql`SELECT r.id, r.voucher_no, r.voucher_date, r.party_name, r.bill_ref, r.amount::float AS amount, l.state, l.order_id
        FROM tl_receipts r LEFT JOIN tl_receipt_links l ON l.tl_row_id = r.id ORDER BY r.voucher_date DESC, r.id DESC`)
    : await prisma.$queryRaw<Row[]>(sql`SELECT r.id, r.voucher_no, r.voucher_date, r.party_name, r.bill_ref, r.amount::float AS amount, NULL::text AS state, NULL::int AS order_id
        FROM tl_receipts r ORDER BY r.voucher_date DESC, r.id DESC`);
  const lines: CollectionLine[] = rows.map((r) => ({ id: String(r.id), voucherNo: r.voucher_no, date: ymd(r.voucher_date)!, party: r.party_name, billRef: r.bill_ref, amount: Number(r.amount) || 0, state: r.state, orderId: r.order_id }));
  return { lines, byMonth: collectionsByMonth(lines), asOf: lines[0]?.date ?? null };
});

/** Home / Money tile: this month, last month, an 8-month spark; null = T09 not loaded. */
export async function collectedTile(today: string): Promise<{ month: string; thisMonth: number; lastMonth: number; spark: number[]; asOf: string | null } | null> {
  const c = await customerCollections();
  if (!c) return null;
  const month = today.slice(0, 7);
  return { month, thisMonth: c.byMonth.get(month) ?? 0, lastMonth: c.byMonth.get(prevMonth(month)) ?? 0, spark: lastMonths(c.byMonth, month, 8).map((m) => m.collected), asOf: c.asOf };
}

/** Customer receipt lines of one month (drill list of the tile). */
export async function collectionLinesOf(month: string): Promise<{ lines: CollectionLine[]; total: number; other: number; asOf: string | null } | null> {
  const c = await customerCollections();
  if (!c) return null;
  const inMonth = c.lines.filter((l) => l.date.startsWith(month));
  const lines = inMonth.filter(isCustomerReceipt);
  return { lines, total: c.byMonth.get(month) ?? 0, other: inMonth.length - lines.length, asOf: c.asOf };
}
