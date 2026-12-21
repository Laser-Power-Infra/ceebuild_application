// STOCK_ORIGIN_2112 (rule 299, Puja 21-12-2026): first fill of stock_origin – which order every store bar / offcut and
// cut piece was bought or cut for. Dry run lists every row with its basis; apply writes the AUTO rows (Admin choices kept);
// the daily job 'stock-origin' keeps it up to date. Undo = stock_origin back as in the run's copy.
import type { Client as PgClient } from 'pg';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

export const STOCK_ORIGIN_LABEL = 'Stock origin (rule 299, Puja 21-12-2026 "har stock / offcut k against mark krna ki ye section kiske against tha"): every store bar / offcut and cut piece gets the order it was bought / cut for – own record (reserved indent, job / card, cut piece order) > mark on one live BOM > purchase mapping (RM receipts + Tally purchases linked to orders, same section, before it came into stock; one order = From purchase, else latest = Assumed) > Not traced. Shown on Factory › Stock. Dry run lists the rows; Undo = back as before.';

type Row = Record<string, unknown>;

export async function runStockOrigin2112(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { computeStockOrigins, saveStockOrigins } = await import('@/modules/stores/server/stockOrigin');
  const { worksOrderNo } = await import('@/lib/orders/worksOrder');
  const rows = await computeStockOrigins();
  const res = apply ? await saveStockOrigins(rows, user!.name) : null;
  const act = rows.filter((r) => r.active);
  const n = (b: string) => act.filter((r) => r.basis === b).length;
  const summary: Row[] = [
    { Item: 'Mode', Value: apply ? 'APPLY' : 'Dry run – nothing written' },
    { Item: 'Stock rows checked (store + cut pieces)', Value: rows.length },
    { Item: 'Active rows', Value: act.length },
    { Item: 'Own record (indent / job / card / cut piece order)', Value: n('RECORD') },
    { Item: 'Mark on one live BOM', Value: n('BOM_MARK') },
    { Item: 'From purchase (only one order bought the section)', Value: n('PURCHASE') },
    { Item: 'Assumed – last purchase of the section', Value: n('PURCHASE_ASSUMED') },
    { Item: 'Not traced', Value: n('NOT_TRACED') },
    ...(res ? [{ Item: 'Written', Value: res.saved }, { Item: 'Admin choices kept', Value: res.kept }] : []),
  ];
  const sheet: Row[] = rows.map((r) => ({ Kind: r.sourceKind === 'STORE' ? 'Store bar / offcut' : 'Cut piece', Row: r.sourceId, Active: r.active ? 'yes' : 'no', Section: r.section, 'Length mm': r.lengthMm, Pcs: r.pcs, Order: r.orderId ? worksOrderNo(r.orderId) : '–', Basis: r.basis, How: r.how }));
  return { Summary: summary, Rows: sheet };
}

/** Undo: stock_origin rows of the run back as in its copy (rows the run added are removed). */
export async function undoStockOrigin(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const b = bk('stock_origin');
  const gone = (await c.query(`DELETE FROM stock_origin WHERE set_by_name = $1 AND basis <> 'MANUAL'`, [runUser])).rowCount ?? 0;
  const back = b ? ((await c.query(`INSERT INTO stock_origin SELECT * FROM ${b} x WHERE NOT EXISTS (SELECT 1 FROM stock_origin s WHERE s.source_kind = x.source_kind AND s.source_id = x.source_id)`)).rowCount ?? 0) : 0;
  return `stock origin: ${gone} row(s) of the run removed, ${back} earlier row(s) put back`;
}
