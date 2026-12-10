// Order 9 report (Puja 09-12-2026, Assam DTR fencing OZ26826-003): READ ONLY – the dry run lists everything that
// belongs to / mentions order 9 before any data fix (split of the 33 sets into a new order, M1/M2 short supply,
// production entry #10, the 36,220 kg "dispatched" figure). Apply is refused: the fix is a separate job, run only
// after Puja has read this report.
import type { JobCtx, JobReport } from './jobTypes';

const ORDER_ID = 9;
const TEXT_HITS = ['OZ26826-003', 'OZ26826003', 'CEE-000538', 'CEE-000542', 'M926Y-101', 'M926Y-090', '133 set', 'LG-9-CIND164'];
const SKIP = /^(bk_|app_files$|app_maintenance_|_prisma_|pg_|lg_raw|tl_raw)/;
const MAX_ROWS = 2000;

type Row = Record<string, unknown>;

/** Excel-safe values (bigint, json, bytes, long text). */
function clean(rows: Row[]): Row[] {
  return rows.map((r) => {
    const o: Row = {};
    for (const [k, v] of Object.entries(r)) {
      if (typeof v === 'bigint') o[k] = Number(v);
      else if (v instanceof Uint8Array) o[k] = `[${v.length} bytes]`;
      else if (v instanceof Date) o[k] = v.toISOString();
      else if (v && typeof v === 'object') o[k] = JSON.stringify(v).slice(0, 30000);
      else if (typeof v === 'string') o[k] = v.slice(0, 30000);
      else o[k] = v;
    }
    return o;
  });
}

export async function runOrderReport(ctx: JobCtx): Promise<JobReport> {
  if (ctx.apply) throw new Error('Report only – use Dry run. The order 9 fix is a separate job, after the report is checked.');
  const { prisma } = await import('@/lib/prisma');
  const q = async (sql: string, ...args: unknown[]): Promise<Row[]> => {
    try {
      return clean(await prisma.$queryRawUnsafe<Row[]>(sql, ...args));
    } catch (e) {
      return [{ error: String((e as Error)?.message ?? e).slice(0, 500), sql: sql.slice(0, 300) }];
    }
  };
  const exists = async (t: string) => ((await q(`SELECT to_regclass($1)::text AS t`, `public.${t}`))[0]?.t ? true : false);

  // 1. Every table with an order_id column: rows of order 9.
  const tables = (await q(
    `SELECT c.table_name AS t FROM information_schema.columns c JOIN information_schema.tables x ON x.table_name = c.table_name AND x.table_schema = c.table_schema
     WHERE c.table_schema = 'public' AND c.column_name = 'order_id' AND x.table_type = 'BASE TABLE' ORDER BY 1`,
  )).map((r) => String(r.t)).filter((t) => !SKIP.test(t));
  const byTable: Row[] = [];
  const sheets: JobReport = {};
  for (const t of tables) {
    const n = Number((await q(`SELECT count(*)::int AS n FROM "${t}" WHERE order_id = $1`, ORDER_ID))[0]?.n ?? 0);
    if (!n) continue;
    byTable.push({ table: t, rows_of_order_9: n });
    sheets[`o9 ${t}`.slice(0, 31)] = await q(`SELECT * FROM "${t}" WHERE order_id = $1 ORDER BY 1 LIMIT ${MAX_ROWS}`, ORDER_ID);
  }

  // 2. The order, its BOM uploads / pieces, indents, entry #10, dispatch kg sources.
  const order = await q(`SELECT * FROM orders WHERE id = $1 OR po_number ILIKE 'OZ26826%' ORDER BY id`, ORDER_ID);
  const bomPieces = (await exists('bom_pieces'))
    ? await q(`SELECT u.id AS upload_id, u.created_at AS upload_at, p.* FROM bom_uploads u JOIN bom_pieces p ON p.upload_id = u.id WHERE u.order_id = $1 ORDER BY u.id, p.id LIMIT ${MAX_ROWS}`, ORDER_ID)
    : [];
  const indentLines = (await exists('rm_indent_lines'))
    ? await q(`SELECT i.indent_no, i.status AS indent_status, l.* FROM rm_indents i JOIN rm_indent_lines l ON l.indent_id = i.id WHERE i.order_id = $1 ORDER BY i.id, l.id LIMIT ${MAX_ROWS}`, ORDER_ID)
    : [];
  const entry10 = await q(`SELECT * FROM production_entries WHERE id = 10`);
  const entry10Daily = (await exists('daily_production_entries')) ? await q(`SELECT * FROM daily_production_entries WHERE id = 10`) : [];
  const lgDispatch = await q(
    `SELECT ld.*, lo.order_id AS app_order_id, lo.po_no AS lg_po_no FROM lg_v_dispatch ld JOIN lg_order lo ON lo.id = ld.eff_lg_order_id WHERE lo.order_id = $1 ORDER BY 1 LIMIT ${MAX_ROWS}`,
    ORDER_ID,
  );
  const tally = await q(
    `SELECT l.share, l.linked_by_name, s.* FROM tl_order_links l JOIN tl_sales s ON s.id = l.tl_row_id WHERE l.tl_table = 'tl_sales' AND l.order_id = $1 ORDER BY s.id LIMIT ${MAX_ROWS}`,
    ORDER_ID,
  );
  const approvals = (await exists('approval_requests'))
    ? await q(`SELECT * FROM approval_requests r WHERE r::text ILIKE '%OZ26826%003%' OR r::text ILIKE '%"orderId":9,%' OR r::text ILIKE '%"orderId": 9,%' ORDER BY id LIMIT ${MAX_ROWS}`)
    : [];
  const kg = await q(
    `SELECT
       (SELECT sum(p.total_wt_kg) FROM bom_pieces p WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = $1))::float AS bom_kg_latest_upload,
       (SELECT sum(x.wt_kg) FROM dispatches x WHERE x.order_id = $1)::float AS app_dispatch_kg,
       (SELECT sum(coalesce(ld.kg_std, ld.kg_legacy)) FROM lg_v_dispatch ld JOIN lg_order lo ON lo.id = ld.eff_lg_order_id WHERE lo.order_id = $1)::float AS dispatch_register_kg,
       (SELECT count(*) FROM lg_v_dispatch ld JOIN lg_order lo ON lo.id = ld.eff_lg_order_id WHERE lo.order_id = $1)::int AS dispatch_register_rows`,
    ORDER_ID,
  );

  // 3. Text search: any row anywhere that names the PO / dockets / MC / 133 sets / old indent (not only order_id tables).
  const all = (await q(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)).map((r) => String(r.t)).filter((t) => !SKIP.test(t));
  const textHits: Row[] = [];
  const pattern = TEXT_HITS.map((s) => s.replace(/'/g, "''"));
  for (const t of all) {
    const where = pattern.map((p) => `t::text ILIKE '%${p}%'`).join(' OR ');
    const rows = await q(`SELECT * FROM "${t}" t WHERE ${where} LIMIT 200`);
    if (rows.length && rows[0]?.error) {
      textHits.push({ table: t, hits: 'error', sample: String(rows[0].error) });
      continue;
    }
    for (const r of rows) {
      const s = JSON.stringify(r);
      textHits.push({ table: t, id: r.id ?? null, matches: TEXT_HITS.filter((h) => s.toLowerCase().includes(h.toLowerCase())).join(', '), row: s.slice(0, 2000) });
    }
  }

  return {
    Summary: [
      { item: 'Order 9 (report only – nothing written)', value: String(order.find((o) => o.id === ORDER_ID)?.po_number ?? '?') },
      { item: 'BOM kg (latest upload)', value: kg[0]?.bom_kg_latest_upload ?? null },
      { item: 'App dispatches kg', value: kg[0]?.app_dispatch_kg ?? null },
      { item: 'Old dispatch register kg (counted as dispatched)', value: kg[0]?.dispatch_register_kg ?? null },
      { item: 'Old dispatch register rows linked to order 9', value: kg[0]?.dispatch_register_rows ?? null },
      { item: 'Tally sales rows linked', value: tally.length },
      { item: 'Tables with order 9 rows', value: byTable.length },
      { item: 'Rows elsewhere naming OZ26826-003 / CEE-000538 / CEE-000542 / M926Y-101 / 133 set / LG-9-CIND164', value: textHits.length },
      { item: 'Production entry #10 found', value: entry10.length + entry10Daily.length },
    ],
    'Tables (order_id = 9)': byTable,
    Orders: order,
    'BOM pieces (all uploads)': bomPieces,
    'Indent lines': indentLines,
    'Dispatch register (36,220?)': lgDispatch,
    'Tally sales linked': tally,
    'Approvals (stock-assign …)': approvals,
    'Entry #10': [...entry10, ...entry10Daily],
    'Text hits (all tables)': textHits,
    ...sheets,
  };
}
