import { prisma } from '@/lib/prisma';

/** Last selling price of the same item on an earlier docket (Costing & offers "Old selling price" column; never on the offer). */
export interface OldPrice {
  price: string;
  unit: string | null;
  docketNo: string | null;
  /** yyyy-mm-dd: the earlier docket's date. */
  date: string | null;
}

/**
 * Old selling price per item id (Minmoy 10-12-2026): the newest earlier item with a price on ANOTHER docket, matched by the
 * same party item name (spaces / case ignored), else the same our item name + size. Shown in the dockets table only –
 * the offer page / PDF never print it.
 */
export async function oldSellingPrices(items: { id: number }[]): Promise<Record<number, OldPrice>> {
  const ids = [...new Set(items.map((i) => i.id))].filter((n) => Number.isInteger(n));
  if (!ids.length) return {};
  const rows = await prisma.$queryRaw<{ id: number; price: string; unit: string | null; docket_no: string | null; dt: Date | null }[]>`
    SELECT i.id, p.price, p.unit, p.docket_no, p.dt
    FROM "iteam-table" i
    JOIN LATERAL (
      SELECT btrim(o.price) AS price, coalesce(nullif(btrim(o.uom_of_qtn), ''), o.uom) AS unit, o.docket_no_qtn_no AS docket_no,
             coalesce(d.created_at, o.created_at) AS dt,
             CASE WHEN regexp_replace(upper(coalesce(o.item_name_party, '')), '\s+', '', 'g') = regexp_replace(upper(coalesce(i.item_name_party, '')), '\s+', '', 'g')
                   AND btrim(coalesce(i.item_name_party, '')) <> '' THEN 0 ELSE 1 END AS rank
      FROM "iteam-table" o
      LEFT JOIN "docket-party-name" d ON upper(btrim(d.docket_no_qtn_no)) = upper(btrim(o.docket_no_qtn_no))
      WHERE o.id <> i.id
        AND upper(btrim(coalesce(o.docket_no_qtn_no, ''))) <> upper(btrim(coalesce(i.docket_no_qtn_no, '')))
        AND coalesce(btrim(o.price), '') ~ '^[0-9]+(\.[0-9]+)?$' AND btrim(o.price)::numeric > 0
        AND coalesce(d.created_at, o.created_at) <= coalesce((SELECT created_at FROM "docket-party-name" x WHERE upper(btrim(x.docket_no_qtn_no)) = upper(btrim(i.docket_no_qtn_no)) LIMIT 1), now())
        AND (
          (btrim(coalesce(i.item_name_party, '')) <> '' AND regexp_replace(upper(coalesce(o.item_name_party, '')), '\s+', '', 'g') = regexp_replace(upper(coalesce(i.item_name_party, '')), '\s+', '', 'g'))
          OR (btrim(coalesce(i.our_item_name, '')) <> '' AND upper(btrim(o.our_item_name)) = upper(btrim(i.our_item_name))
              AND upper(btrim(coalesce(o.size, ''))) = upper(btrim(coalesce(i.size, ''))) AND btrim(coalesce(i.size, '')) <> '')
        )
      ORDER BY rank, dt DESC, o.id DESC
      LIMIT 1
    ) p ON true
    WHERE i.id = ANY(${ids}::int[])`;
  const out: Record<number, OldPrice> = {};
  for (const r of rows) out[r.id] = { price: r.price, unit: r.unit, docketNo: r.docket_no, date: r.dt ? r.dt.toISOString().slice(0, 10) : null };
  return out;
}
