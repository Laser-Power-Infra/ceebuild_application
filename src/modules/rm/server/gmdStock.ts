import 'server-only';
import { stockRowMatches, stockSearchWords } from '@/lib/gmd/stockMatch';

// GMD physical stock (enquiry-to-quotation app, table "PhysicalStock" in its stock database) read-only, for the
// bought-out lines of Ceebuild indents (Puja 21-12-2026). Connection: env GMD_STOCK_DATABASE_URL (repo secret of the same
// name, set by an Admin, written to .env.production by the deploy; never in the repo). Not set / not reachable = note.

export interface GmdStockHit {
  erpCode: string | null;
  text: string;
  availableQty: number;
  /** Booked for GMD valve contracts (StockAllocation, manual + locked offers). */
  valveQty: number;
  /** availableQty − valveQty, never below 0: what Ceebuild may take (Puja 21-12-2026 "stock valve minus krk dikhe"). */
  freeQty: number;
}

type Row = { erp_code: string | null; txt: string; qty: string | null; booked: string | null };
let cache: { at: number; rows: Row[] } | null = null;

async function stockRows(): Promise<Row[] | string> {
  const url = process.env.GMD_STOCK_DATABASE_URL;
  if (!url) return 'GMD stock not linked (GMD_STOCK_DATABASE_URL not set)';
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.rows;
  const { Client } = await import('pg');
  const c = new Client({ connectionString: url, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  try {
    await c.connect();
    const r = await c.query<Row>(
      `SELECT ps.erp_code, concat_ws(' ', l2_valve_type, l4_component, l5_material, l6_std, dimension, l7_dimension, l8_item_category, item_type, remarks) AS txt, available_qty AS qty,
              (SELECT COALESCE(SUM(sa.qty), 0) FROM "StockAllocation" sa
                WHERE sa."erpCode" = ps.erp_code AND (sa.location IS NULL OR ps.location IS NULL OR upper(sa.location) = upper(ps.location)))::text AS booked
         FROM "PhysicalStock" ps
        WHERE replace(btrim(coalesce(available_qty, '')), ',', '') ~ '^[0-9]+([.][0-9]+)?$' AND replace(btrim(available_qty), ',', '')::numeric > 0`,
    );
    cache = { at: Date.now(), rows: r.rows };
    return r.rows;
  } catch (e) {
    return `GMD stock not reachable: ${(e instanceof Error ? e.message : String(e)).slice(0, 120)}`;
  } finally {
    await c.end().catch(() => null);
  }
}

/** Per bought-out item: GMD stock rows that match (kind + sizes), or the reason none could be looked up. */
export async function gmdStockFor(items: string[]): Promise<Map<string, GmdStockHit[] | string>> {
  const out = new Map<string, GmdStockHit[] | string>();
  if (!items.length) return out;
  const rows = await stockRows();
  for (const item of new Set(items)) {
    if (typeof rows === 'string') {
      out.set(item, rows);
      continue;
    }
    const words = stockSearchWords(item);
    if (!words.length) continue;
    out.set(
      item,
      rows
        .filter((r) => stockRowMatches(r.txt, words))
        .map((r) => {
          const availableQty = Number(String(r.qty).replace(/,/g, ''));
          const valveQty = Number(r.booked ?? 0) || 0;
          return { erpCode: r.erp_code, text: r.txt.replace(/\s+/g, ' ').trim().slice(0, 120), availableQty, valveQty, freeQty: Math.max(0, availableQty - valveQty) };
        })
        .sort((a, b) => b.freeQty - a.freeQty)
        .slice(0, 5),
    );
  }
  return out;
}
