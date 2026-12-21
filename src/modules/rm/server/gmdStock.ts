import 'server-only';
import { prisma } from '@/lib/prisma';
import { GMD_NOT_LINKED, GMD_NOT_REACHABLE, gmdItemKey, gmdNote, type GmdNote, type GmdRow } from '@/lib/gmd/stockMatch';

// GMD physical stock (enquiry-to-quotation app, table "PhysicalStock" in its stock database) read-only, for the
// bought-out lines of Ceebuild indents (rule 296, Puja 21-12-2026). Connection: env GMD_STOCK_DATABASE_URL (repo secret of
// the same name, set by an Admin, written to .env.production by the deploy; never in the repo). Nothing is written to GMD
// and its rows are not copied: one read, kept 10 minutes in memory.

type Row = { erp_code: string | null; txt: string; unit: string | null; qty: string | null; booked: string | null };
export type GmdStock = { rows: GmdRow[]; at: number } | string;
let cache: { at: number; rows: GmdRow[] } | null = null;

export async function gmdStockRows(): Promise<GmdStock> {
  const url = process.env.GMD_STOCK_DATABASE_URL;
  if (!url) return GMD_NOT_LINKED;
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache;
  const { Client } = await import('pg');
  const c = new Client({ connectionString: url, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  try {
    await c.connect();
    // read-only transaction: even a wrong statement can never change GMD data
    await c.query('BEGIN TRANSACTION READ ONLY');
    const r = await c.query<Row>(
      `SELECT ps.erp_code, concat_ws(' ', l2_valve_type, l4_component, l5_material, l6_std, dimension, l7_dimension, l8_item_category, item_type, remarks) AS txt,
              nullif(btrim(ps.rate_unit), '') AS unit, available_qty AS qty,
              (SELECT COALESCE(SUM(sa.qty), 0) FROM "StockAllocation" sa
                WHERE sa."erpCode" = ps.erp_code AND (sa.location IS NULL OR ps.location IS NULL OR upper(sa.location) = upper(ps.location)))::text AS booked
         FROM "PhysicalStock" ps
        WHERE replace(btrim(coalesce(available_qty, '')), ',', '') ~ '^[0-9]+([.][0-9]+)?$' AND replace(btrim(available_qty), ',', '')::numeric > 0`,
    );
    await c.query('COMMIT');
    cache = { at: Date.now(), rows: r.rows.map((x) => ({ erpCode: x.erp_code, text: x.txt, unit: x.unit, availableQty: Number(String(x.qty).replace(/,/g, '')), valveQty: Number(x.booked ?? 0) || 0 })) };
    return cache;
  } catch (e) {
    // only the error code: the message can carry the host / user of the connection
    console.error('[gmd stock] not reachable', (e as { code?: string })?.code ?? (e as Error)?.name);
    return GMD_NOT_REACHABLE;
  } finally {
    await c.end().catch(() => null);
  }
}

/** Saved matches: indent item key -> GMD ERP code ('' = confirmed not a GMD item). Empty while the table is not there. */
export async function gmdItemMap(): Promise<Map<string, string>> {
  const rows = await prisma.$queryRaw<{ item_key: string; erp_code: string }[]>`SELECT item_key, erp_code FROM gmd_item_map`.catch(() => []);
  return new Map(rows.map((r) => [r.item_key, r.erp_code]));
}

/** Per bought-out item: the note for the indent register (null = not looked up, e.g. square washers). */
export async function gmdStockFor(items: string[]): Promise<Map<string, GmdNote>> {
  const out = new Map<string, GmdNote>();
  if (!items.length) return out;
  const [stock, map] = await Promise.all([gmdStockRows(), gmdItemMap()]);
  for (const item of new Set(items)) {
    const note = gmdNote(item, stock, map.get(gmdItemKey(item)));
    if (note) out.set(item, note);
  }
  return out;
}
