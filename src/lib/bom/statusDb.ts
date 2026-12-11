import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { FLAGS } from '@/modules/bom/columns';
import { toBomStatus, type BomStatus, type BomStatusRow } from './chip';

const ANY_FLAG = Prisma.sql`(${Prisma.join(FLAGS.map((f) => Prisma.raw(`p.${f.column}`)), ' OR ')})`;

/**
 * BOM status of many orders in one query (Puja 10-12-2026, BOM chip on every page): the latest upload per order
 * (= the order's BOM, as on the BOM tab), its revision (count of uploads) and rows with issues. Orders without an
 * upload come back as "No BOM". Never throws for a bad id list; a DB error is the caller's (shown as "–").
 */
export async function bomStatusFor(orderIds: Iterable<number | null | undefined>): Promise<Map<number, BomStatus>> {
  const ids = [...new Set([...orderIds].filter((x): x is number => Number.isInteger(x) && (x as number) > 0))];
  const out = new Map<number, BomStatus>();
  if (!ids.length) return out;
  const rows = await prisma.$queryRaw<BomStatusRow[]>(Prisma.sql`
    SELECT u.order_id, u.id AS upload_id, u.status, u.file_name, u.sheet_name, u.confirmed_by_name, u.confirmed_at,
      u.override_note, u.uploaded_by_name, u.created_at,
      (SELECT count(*) FROM bom_uploads x WHERE x.order_id = u.order_id)::int AS uploads,
      (SELECT count(*) FROM bom_pieces p WHERE p.upload_id = u.id AND NOT p.scope_removed AND ${ANY_FLAG})::int AS issues
    FROM (SELECT DISTINCT ON (order_id) * FROM bom_uploads WHERE order_id = ANY(${ids}::int[]) ORDER BY order_id, id DESC) u`);
  const byOrder = new Map(rows.map((r) => [Number(r.order_id), r]));
  for (const id of ids) out.set(id, toBomStatus(id, byOrder.get(id)));
  return out;
}

/** One order's BOM status (job card print, card PDF). */
export async function bomStatusOf(orderId: number): Promise<BomStatus> {
  return (await bomStatusFor([orderId])).get(orderId) ?? toBomStatus(orderId, null);
}
