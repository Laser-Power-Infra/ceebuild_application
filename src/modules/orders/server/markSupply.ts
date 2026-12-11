import 'server-only';
import { Prisma } from '@prisma/client';
import type { prisma } from '@/lib/prisma';

// Supply recorded per order + mark without a dispatch (order_mark_supply, migration 20261219120000_order_mark_supply;
// first rows: Maintenance job ORDER9_SPLIT_1112, Puja 11-12-2026 – OZ26826-003 supplied 100 sets except M1 / M2).
// One read for the open-qty netting (stock assign, auto-assign, "Can start now from stock", RM indent "Met from stock"):
//   suppliedPcs = active SUPPLIED rows (legacy supply, billed – counted as supplied / dispatched pieces of the mark);
//   shortPcs    = active SHORT_SUPPLY rows (pieces still owed on THIS order – a label, never counted as supplied).
// Mark = upper(btrim(mark_no)) (same key as cutPiecesByMark). The table not there yet (migration not applied) = empty.

const sql = Prisma.sql;
type Db = Prisma.TransactionClient | typeof prisma;

export interface MarkSupply {
  orderId: number;
  /** upper(btrim(mark_no)) */
  mark: string;
  suppliedPcs: number;
  shortPcs: number;
  /** Labels of the active rows ("Supplied – legacy dispatch (billed, invoices mapped)", "Short supply – …"). */
  labels: string[];
  /** Tally invoice nos. of the SUPPLIED rows. */
  invoiceRefs: string[];
  sources: string[];
}

export async function markSupplyTableReady(db: Db): Promise<boolean> {
  const r = await db.$queryRaw<{ t: string | null }[]>(sql`SELECT to_regclass('order_mark_supply')::text AS t`).catch(() => [{ t: null }]);
  return !!r[0]?.t;
}

/** Recorded supply per order + mark of the given orders (all orders when `orderIds` is null). */
export async function markSupplyByOrder(db: Db, orderIds: number[] | null): Promise<MarkSupply[]> {
  if (orderIds && !orderIds.length) return [];
  if (!(await markSupplyTableReady(db))) return [];
  const where = orderIds ? sql`AND order_id IN (${Prisma.join(orderIds)})` : sql``;
  const rows = await db.$queryRaw<{ order_id: number; mark: string; kind: string; pcs: number; label: string; source: string; invoice_refs: string[] | null }[]>(sql`
    SELECT order_id, upper(btrim(mark_no)) AS mark, kind, pcs, label, source, invoice_refs FROM order_mark_supply WHERE active ${where} ORDER BY id`);
  const out = new Map<string, MarkSupply>();
  for (const r of rows) {
    const k = `${r.order_id}|${r.mark}`;
    const m = out.get(k) ?? { orderId: Number(r.order_id), mark: r.mark, suppliedPcs: 0, shortPcs: 0, labels: [], invoiceRefs: [], sources: [] };
    if (r.kind === 'SUPPLIED') {
      m.suppliedPcs += Number(r.pcs) || 0;
      for (const x of r.invoice_refs ?? []) if (x && !m.invoiceRefs.includes(x)) m.invoiceRefs.push(x);
    } else if (r.kind === 'SHORT_SUPPLY') m.shortPcs += Number(r.pcs) || 0;
    if (r.label && !m.labels.includes(r.label)) m.labels.push(r.label);
    if (r.source && !m.sources.includes(r.source)) m.sources.push(r.source);
    out.set(k, m);
  }
  return [...out.values()];
}

/** order id -> mark -> pieces recorded supplied (SUPPLIED rows only). */
export async function suppliedPcsByMark(db: Db, orderIds: number[] | null): Promise<Map<number, Map<string, number>>> {
  const out = new Map<number, Map<string, number>>();
  for (const r of await markSupplyByOrder(db, orderIds)) {
    if (!r.suppliedPcs) continue;
    const m = out.get(r.orderId) ?? new Map<string, number>();
    m.set(r.mark, (m.get(r.mark) ?? 0) + r.suppliedPcs);
    out.set(r.orderId, m);
  }
  return out;
}
