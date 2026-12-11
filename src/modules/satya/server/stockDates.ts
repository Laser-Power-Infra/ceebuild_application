import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { dateDay, istDay, minDay, remnantBookingDay, remnantJobNo, storeParentId, storeRowDates, type DatedQty, type StockDates, type StoreRowFacts } from '@/lib/factory/stockDates';

// Facts for the Factory › Stock dates (Puja 11-12-2026, rules in src/lib/factory/stockDates.ts): one grouped read per
// source – production entries per order + mark + operation + day, accepted RM lots per order + receipt day, store rows
// (split chain, excess of a production entry, remnant of a job booking). Never a read per row.

const sql = Prisma.sql;

export interface StockDateFacts {
  /** `${orderId}|${MARK}` -> production entries (operation, production date, pieces). */
  entries: Map<string, { op: string; date: string; pcs: number }[]>;
  /** orderId -> accepted RM lots (kg) per receipt date. */
  lots: Map<number, DatedQty[]>;
  /** rm_store_stock id -> dates. */
  store: Map<number, StockDates>;
}

const empty = <K, V>() => new Map<K, V>();

/** Same lots as loadOrderFacts (accepted, replanned, debit note), by receipt date. */
async function lotsByDate(orderIds: number[]): Promise<Map<number, DatedQty[]>> {
  const out = new Map<number, DatedQty[]>();
  if (!orderIds.length) return out;
  const rows = await prisma.$queryRaw<{ orderId: number; d: Date; kg: number }[]>(sql`
    SELECT r.order_id AS "orderId", r.receipt_date AS d, coalesce(sum(coalesce(l.wt_kg, l.nos * l.measured_length_mm / 1000.0 * s.kg_per_m)), 0)::float AS kg
    FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id LEFT JOIN section_master s ON s.section_key = l.section_key
    WHERE r.order_id IN (${Prisma.join(orderIds)}) AND l.decision IN ('ACCEPTED', 'ACCEPTED_REPLANNED', 'DEBIT_NOTE') GROUP BY 1, 2`);
  for (const r of rows) {
    const date = dateDay(r.d);
    if (date && r.kg > 0) out.set(r.orderId, [...(out.get(r.orderId) ?? []), { date, qty: r.kg }]);
  }
  return out;
}

async function entriesByMark(orderIds: number[]): Promise<StockDateFacts['entries']> {
  const out: StockDateFacts['entries'] = new Map();
  if (!orderIds.length) return out;
  const rows = await prisma.$queryRaw<{ orderId: number; mark: string; op: string; d: Date; pcs: number }[]>(sql`
    SELECT order_id AS "orderId", upper(btrim(mark_no)) AS mark, operation AS op, entry_date AS d, coalesce(sum(pieces), 0)::int AS pcs
    FROM production_entries WHERE order_id IN (${Prisma.join(orderIds)}) GROUP BY 1, 2, 3, 4`);
  for (const r of rows) {
    const date = dateDay(r.d);
    if (!date) continue;
    const k = `${r.orderId}|${r.mark}`;
    out.set(k, [...(out.get(k) ?? []), { op: r.op, date, pcs: r.pcs }]);
  }
  return out;
}

/** Store rows: the rows they were split from (a few levels, one read per level), excess / remnant production dates. */
async function storeDates(rows: { id: number; createdAt: Date; note: string | null }[]): Promise<Map<number, StockDates>> {
  const all = new Map(rows.map((r) => [r.id, r]));
  for (let level = 0; level < 6; level++) {
    const miss = [...new Set([...all.values()].map((r) => storeParentId(r.note)).filter((p): p is number => p !== null && !all.has(p)))];
    if (!miss.length) break;
    const found = await prisma.rmStoreStock.findMany({ where: { id: { in: miss } }, select: { id: true, createdAt: true, note: true } });
    if (!found.length) break;
    for (const r of found) all.set(r.id, r);
  }
  const ids = [...all.keys()];
  const jobs = [...new Set([...all.values()].map((r) => remnantJobNo(r.note)).filter((j): j is string => !!j))];
  const [excess, bookings] = await Promise.all([
    ids.length ? prisma.productionLog.findMany({ where: { excessStockId: { in: ids } }, select: { excessStockId: true, entryDate: true } }) : [],
    jobs.length
      ? prisma.$queryRaw<{ jobNo: string; entryDate: Date; createdAt: Date }[]>(sql`
          SELECT j.job_no AS "jobNo", b.entry_date AS "entryDate", b.created_at AS "createdAt"
          FROM production_job_bookings b JOIN production_job_lines l ON l.id = b.job_line_id JOIN production_jobs j ON j.id = l.job_id
          WHERE b.remnants_returned > 0 AND j.job_no IN (${Prisma.join(jobs)})`)
      : [],
  ]);
  const excessDay = new Map<number, string | null>();
  for (const e of excess) if (e.excessStockId !== null) excessDay.set(e.excessStockId, minDay(excessDay.get(e.excessStockId) ?? null, dateDay(e.entryDate)));
  const bookingsOf = new Map<string, { createdAt: Date; entryDate: string | null }[]>();
  for (const b of bookings) bookingsOf.set(b.jobNo, [...(bookingsOf.get(b.jobNo) ?? []), { createdAt: b.createdAt, entryDate: dateDay(b.entryDate) }]);
  const facts = new Map<number, StoreRowFacts>();
  for (const r of all.values()) {
    const job = remnantJobNo(r.note);
    facts.set(r.id, { created: istDay(r.createdAt), parentId: storeParentId(r.note), madeOn: excessDay.get(r.id) ?? (job ? remnantBookingDay(r.createdAt, bookingsOf.get(job) ?? []) : null) });
  }
  return new Map(rows.map((r) => [r.id, storeRowDates(r.id, facts)]));
}

/** Dates facts of the Stock rows; a failed read leaves that part empty (dates "–"), never the stock list. */
export async function loadStockDateFacts(orderIds: number[], storeRows: { id: number; createdAt: Date; note: string | null }[]): Promise<StockDateFacts> {
  const [entries, lots, store] = await Promise.all([
    entriesByMark(orderIds).catch(() => empty<string, { op: string; date: string; pcs: number }[]>()),
    lotsByDate(orderIds).catch(() => empty<number, DatedQty[]>()),
    storeDates(storeRows).catch(() => empty<number, StockDates>()),
  ]);
  return { entries, lots, store };
}
