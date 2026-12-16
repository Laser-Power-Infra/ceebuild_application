import 'server-only';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { poNoKey } from '@/lib/orders/poNumber';
import {
  LASER_PURCHASE_MIGRATION,
  LASER_PURCHASE_SOURCE,
  LASER_TABS,
  buildPoIndex,
  cellOf,
  cutWarning,
  duplicateSnapshot,
  fieldCols,
  mapPo,
  mapStats,
  normDate,
  planTab,
  rowLines,
  snapshotDateFromAbout,
  tabSpecFor,
  xlsxCell,
  type Cell,
  type LpCol,
  type LpField,
  type LpRecord,
  type LpTabPlan,
  type MapStats,
  type PoIndex,
  type PoMap,
  type SnapshotRef,
} from '@/lib/legacy/laserPurchase';
import { GSHEET_HASH_PREFIX, workbookCanon } from '@/lib/legacy/laserPurchaseSync';

// Project purchase history (Laser) – rule 245 (Puja 11-12-2026). Loader shared by the Maintenance job
// LASER_PURCHASE_HIST_1112 (workbook file), the Google Sheet sync (job laser-purchase-sync / Sync now – the same
// planLaserLoad / applyLaserLoad, src/modules/legacy/server/laserPurchaseSync.ts) and POST /api/n8n/laser-purchase-import
// (batches per tab), and the reads of the page /sales/laser-purchases. Rules: src/lib/legacy/laserPurchase.ts. Tables: migration
// 20261219140000_laser_purchase_history (raw SQL – not in schema.prisma, like the other recent tables).

const sql = Prisma.sql;

export async function lpTablesReady(): Promise<boolean> {
  const r = await prisma.$queryRaw<{ a: string | null; b: string | null }[]>`SELECT to_regclass('laser_purchase_snapshots')::text AS a, to_regclass('laser_purchase_rows')::text AS b`.catch(() => []);
  return !!(r[0]?.a && r[0]?.b);
}
const notReady = () => new UserError(`Tables not there yet – apply migration ${LASER_PURCHASE_MIGRATION} first (set up by the app on its next start).`);

// ------------------------------------------------------------------ inputs

export interface WorkbookTab {
  sheet: string;
  rows: Cell[][];
  /** Sheet row number of rows[0]. */
  firstRowNo: number;
}

/** Every sheet of the workbook as cells, column A first (letters = the sheet's), rows numbered as in the sheet. */
export async function readLaserWorkbook(buf: Buffer): Promise<WorkbookTab[]> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true, cellText: true });
  return wb.SheetNames.map((sheet) => {
    const ws = wb.Sheets[sheet];
    const ref = ws?.['!ref'];
    if (!ws || !ref) return { sheet, rows: [], firstRowNo: 1 };
    const r = XLSX.utils.decode_range(ref);
    const rows: Cell[][] = [];
    for (let R = r.s.r; R <= r.e.r; R++) {
      const cells: Cell[] = [];
      for (let C = 0; C <= r.e.c; C++) cells.push(xlsxCell(ws[XLSX.utils.encode_cell({ r: R, c: C })] as { t?: string; v?: unknown; w?: string } | undefined));
      rows.push(cells);
    }
    return { sheet, rows, firstRowNo: r.s.r + 1 };
  });
}

/** App orders by PO no. + order ref aliases (no aliases table yet = PO nos. only). */
export async function loadPoIndex(): Promise<{ idx: PoIndex; orders: Map<number, { po: string; client: string | null; cancel: string | null }> }> {
  const [orders, aliases] = await Promise.all([
    prisma.order.findMany({ select: { id: true, poNumber: true, client: true, cancelStatus: true } }),
    prisma.$queryRaw<{ alias_key: string | null; alias: string | null; order_id: number }[]>`SELECT alias_key, alias, order_id FROM order_ref_aliases`.catch(() => []),
  ]);
  return {
    idx: buildPoIndex(orders, aliases.map((a) => ({ aliasKey: a.alias_key, alias: a.alias, orderId: Number(a.order_id) }))),
    orders: new Map(orders.map((o) => [o.id, { po: o.poNumber, client: o.client, cancel: o.cancelStatus }])),
  };
}

export async function snapshotRefs(): Promise<SnapshotRef[]> {
  const r = await prisma.$queryRaw<{ id: number; file_hash: string | null; snapshot_date: Date; loaded_at: Date; loaded_by: string | null }[]>`
    SELECT id, file_hash, snapshot_date, loaded_at, loaded_by FROM laser_purchase_snapshots ORDER BY id`;
  return r.map((x) => ({ id: x.id, fileHash: x.file_hash, snapshotDate: x.snapshot_date.toISOString().slice(0, 10), loadedAt: x.loaded_at.toISOString(), loadedBy: x.loaded_by }));
}

// ------------------------------------------------------------------ file load (Maintenance job)

export interface LaserLoadPlan {
  fileName: string;
  hash: string;
  snapshotDate: string | null;
  dateBasis: string;
  tabs: LpTabPlan[];
  missingTabs: string[];
  dup: SnapshotRef | null;
  warnings: string[];
  cut: string | null;
  stats: MapStats;
  maps: Map<string, PoMap>;
  orders: Map<number, { po: string; client: string | null; cancel: string | null }>;
  ready: boolean;
}

/** Content hash of a workbook: sha-256 over its cells (same data = same hash, whatever the file bytes). */
export const workbookCellsHash = (book: WorkbookTab[]) => `${GSHEET_HASH_PREFIX}${createHash('sha256').update(workbookCanon(book)).digest('hex')}`;

export interface LaserPlanOptions {
  /** Typed snapshot date (Maintenance box) – wins over the About tab. */
  snapshotDate?: unknown;
  /** Used when neither a typed date nor the About tab gives one (Google Sheet sync: the sheet's last change, IST). */
  fallbackDate?: { date: string; basis: string } | null;
  /** 'file' (default) = sha-256 of the file bytes; 'cells' = of the cells (Google Sheet sync – exports differ in bytes). */
  hashOf?: 'file' | 'cells';
}

/** Reads the workbook and decides everything the apply will write (nothing written here). */
export async function planLaserLoad(buf: Buffer, fileName: string, opts: LaserPlanOptions = {}): Promise<LaserLoadPlan> {
  const book = await readLaserWorkbook(buf);
  const hash = opts.hashOf === 'cells' ? workbookCellsHash(book) : createHash('sha256').update(buf).digest('hex');
  const tabs = book.map((t) => planTab(t.sheet, t.rows, t.firstRowNo));
  const missingTabs = LASER_TABS.filter((s) => !tabs.some((t) => t.spec.key === s.key)).map((s) => s.sheet);
  const about = rowLines(tabs.find((t) => t.spec.key === 'about')?.records ?? []);
  const typed = normDate(opts.snapshotDate);
  if (opts.snapshotDate && !typed) throw new UserError(`snapshotDate "${String(opts.snapshotDate)}" is not a date – write yyyy-mm-dd (e.g. snapshotDate=2026-12-09).`);
  const fromAbout = snapshotDateFromAbout(about);
  const fallback = opts.fallbackDate?.date ? opts.fallbackDate : null;
  const snapshotDate = typed ?? fromAbout ?? fallback?.date ?? null;
  const dateBasis = typed ? 'typed in the box' : fromAbout ? 'read from the About tab' : fallback ? fallback.basis : 'not found – type snapshotDate=yyyy-mm-dd in the box';
  const ready = await lpTablesReady();
  const dup = ready ? duplicateSnapshot(hash, await snapshotRefs()) : null;
  const { idx, orders } = await loadPoIndex();
  const all = tabs.flatMap((t) => t.records);
  const stats = mapStats(all, idx);
  const maps = new Map<string, PoMap>();
  for (const r of all) {
    const m = mapPo(r.vrno, idx);
    if (m.key && !maps.has(m.key)) maps.set(m.key, m);
  }
  const poDetail = tabs.find((t) => t.spec.key === 'po-detail');
  const cut = cutWarning(poDetail ? poDetail.records.length : null, about);
  const warnings: string[] = [];
  if (!ready) warnings.push(`Migration ${LASER_PURCHASE_MIGRATION} not applied – apply it before the Apply run.`);
  if (dup) warnings.push(`This file was already loaded as snapshot #${dup.id} (${dup.snapshotDate}, ${dup.loadedBy ?? '–'}) – nothing is loaded again.`);
  if (!snapshotDate) warnings.push('Snapshot date not found in the About tab – type snapshotDate=yyyy-mm-dd in the box (Apply is refused without it).');
  if (missingTabs.length) warnings.push(`Tabs not in the file: ${missingTabs.join(', ')}`);
  if (cut) warnings.push(cut);
  for (const t of tabs) for (const n of t.headerNotes) warnings.push(`${t.spec.sheet}: ${n}`);
  return { fileName, hash, snapshotDate, dateBasis, tabs, missingTabs, dup, warnings, cut, stats, maps, orders, ready };
}

/** Per-tab metadata saved on the snapshot (headers in column order, units, fields) – the page reads it. */
export interface LpTabMeta {
  sheet: string;
  label: string;
  raw?: boolean;
  rows: number;
  cols: Pick<LpCol, 'letter' | 'name' | 'value' | 'unit'>[];
  dupNames: string[];
  headerNotes: string[];
  fields: Partial<Record<LpField, number>>;
}
const tabMeta = (t: LpTabPlan): LpTabMeta => ({
  sheet: t.spec.sheet,
  label: t.spec.label,
  ...(t.spec.raw ? { raw: true } : {}),
  rows: t.records.length,
  cols: t.cols.map((c) => ({ letter: c.letter, name: c.name, ...(c.value ? { value: true, unit: c.unit ?? null } : {}) })),
  dupNames: t.dupNames,
  headerNotes: t.headerNotes,
  fields: fieldCols(t.cols),
});

type Db = Pick<typeof prisma, '$executeRaw' | '$queryRaw'>;
/** Inserts the rows of one tab (500 per statement); a row already there (same snapshot, tab, row no.) is skipped. */
async function insertRows(db: Db, snapshotId: number, tab: string, records: readonly LpRecord[], maps: (vrno: string | null) => PoMap): Promise<number> {
  let n = 0;
  for (let i = 0; i < records.length; i += 500) {
    const part = records.slice(i, i + 500);
    const values = part.map((r) => {
      const m = maps(r.vrno);
      return sql`(${snapshotId}::int, ${tab}::text, ${r.rowNo}::int, ${r.block}::text, ${r.vrno}::text, ${m.key}::text, ${r.itemCode}::text, ${r.itemName}::text, ${r.uom}::text, ${r.party}::text, ${JSON.stringify(r.data)}::jsonb, ${m.orderId}::int, ${r.title ? 'Block title' : m.basis}::text)`;
    });
    n += await db.$executeRaw(sql`
      INSERT INTO laser_purchase_rows (snapshot_id, tab, row_no, block, vrno, vrno_key, item_code, item_name, uom, party, data, order_id, map_basis)
      VALUES ${Prisma.join(values)} ON CONFLICT (snapshot_id, tab, row_no) DO NOTHING`);
  }
  return n;
}

/**
 * Apply of a planned load: one snapshot + every row (loaded_by = the run user, so the Maintenance Undo finds it). The
 * Google Sheet sync loads through here too, as source GSHEET with the sheet's title.
 */
export async function applyLaserLoad(
  plan: LaserLoadPlan,
  byName: string,
  userId: number | null,
  opts: { source?: 'FILE' | 'GSHEET'; sourceTitle?: string | null } = {},
): Promise<{ snapshotId: number | null; rows: number; note: string }> {
  const source = opts.source ?? 'FILE';
  const sourceTitle = opts.sourceTitle?.trim() || LASER_PURCHASE_SOURCE;
  if (!plan.ready) throw notReady();
  if (plan.dup) return { snapshotId: null, rows: 0, note: `Already loaded as snapshot #${plan.dup.id} – nothing loaded.` };
  if (!plan.snapshotDate) throw new UserError('Snapshot date not found in the About tab – type snapshotDate=yyyy-mm-dd in the box.');
  const tabs: Record<string, LpTabMeta> = {};
  const counts: Record<string, number> = {};
  for (const t of plan.tabs) {
    tabs[t.spec.key] = tabMeta(t);
    counts[t.spec.key] = t.records.length;
  }
  const note = [plan.cut, plan.missingTabs.length ? `Tabs not in the file: ${plan.missingTabs.join(', ')}` : null].filter(Boolean).join(' · ') || null;
  const byKey = (vrno: string | null) => plan.maps.get(poNoKey(vrno)) ?? mapPo(null, { byPo: new Map(), byAlias: new Map() });
  const out = await prisma.$transaction(
    async (tx) => {
      const id = (
        await tx.$queryRaw<{ id: number }[]>`
          INSERT INTO laser_purchase_snapshots (source, source_title, snapshot_date, file_name, file_hash, loaded_by, row_counts, tabs, note)
          VALUES (${source}, ${sourceTitle}, ${new Date(`${plan.snapshotDate}T00:00:00Z`)}::date, ${plan.fileName}, ${plan.hash}, ${byName}, ${JSON.stringify(counts)}::jsonb, ${JSON.stringify(tabs)}::jsonb, ${note})
          RETURNING id`
      )[0].id;
      let rows = 0;
      for (const t of plan.tabs) rows += await insertRows(tx, id, t.spec.key, t.records, byKey);
      await tx.editLog.create({
        data: {
          tableName: 'laser_purchase_snapshots',
          recordId: id,
          fieldName: 'loaded',
          oldValue: 'NONE (New Record)',
          newValue: JSON.stringify({ source, title: sourceTitle, snapshotDate: plan.snapshotDate, file: plan.fileName, hash: plan.hash, rows, tabs: counts, ceebuildPos: plan.stats.mapped }).slice(0, 4000),
          userId,
          userName: byName.slice(0, 200),
        },
      });
      return { id, rows };
    },
    { timeout: 600_000, maxWait: 20_000 },
  );
  return { snapshotId: out.id, rows: out.rows, note: `Snapshot #${out.id} (${plan.snapshotDate}) loaded: ${out.rows} rows.` };
}

// ------------------------------------------------------------------ n8n batches (regular update, later)

export interface LaserBatchInput {
  snapshotDate?: unknown;
  tab?: unknown;
  /** Header names in column order (rows as arrays); objects: their keys in order when not given. */
  header?: unknown;
  rows?: unknown;
  /** Sheet row no. of rows[0] (header = row 1); default: after the rows already loaded for the tab. */
  startRow?: unknown;
  sourceTitle?: unknown;
  dryRun?: unknown;
}

/**
 * One batch of one tab from n8n: the snapshot of that date (source N8N, same title) is found or made, the tab's header
 * saved on it the first time, rows added with their sheet row no. (a re-posted batch with startRow adds nothing),
 * PO nos. mapped by the same rules as the file load. Reply: counts per batch.
 */
export async function importLaserBatch(input: LaserBatchInput, byName = 'n8n (automatic)') {
  const snapshotDate = normDate(input.snapshotDate);
  if (!snapshotDate) throw new UserError('snapshotDate missing or not a date (yyyy-mm-dd).');
  const tabName = typeof input.tab === 'string' ? input.tab.trim() : '';
  if (!tabName) throw new UserError('tab missing (sheet name, e.g. "ONE PAGER - PO Detail").');
  if (!Array.isArray(input.rows)) throw new UserError('rows must be a list (arrays with "header", or objects).');
  if (input.rows.length > 5000) throw new UserError('Send at most 5,000 rows per batch.');
  const title = typeof input.sourceTitle === 'string' && input.sourceTitle.trim() ? input.sourceTitle.trim().slice(0, 300) : LASER_PURCHASE_SOURCE;
  const rowsIn = input.rows as unknown[];
  const objs = rowsIn.length > 0 && rowsIn.every((r) => r && typeof r === 'object' && !Array.isArray(r));
  // n8n's Google Sheets rows carry "row_number" (the sheet row): not a column – it gives the first row no.
  const header: string[] | null = Array.isArray(input.header) ? input.header.map((h) => String(h ?? '')) : objs ? Object.keys(rowsIn[0] as object).filter((k) => k !== 'row_number') : null;
  const cells: Cell[][] = rowsIn.map((r) => (Array.isArray(r) ? r.map(cellOf) : r && typeof r === 'object' ? (header ?? Object.keys(r)).map((h) => cellOf((r as Record<string, unknown>)[h])) : [cellOf(r)]));
  const sheetRow0 = objs ? Number((rowsIn[0] as Record<string, unknown>).row_number) : NaN;
  if (input.startRow === undefined && Number.isInteger(sheetRow0) && sheetRow0 > 0) input = { ...input, startRow: sheetRow0 };
  const dry = input.dryRun === true;
  if (!(await lpTablesReady())) throw notReady();

  let snap = (await prisma.$queryRaw<{ id: number; tabs: Record<string, LpTabMeta> }[]>`
    SELECT id, tabs FROM laser_purchase_snapshots WHERE source = 'N8N' AND snapshot_date = ${new Date(`${snapshotDate}T00:00:00Z`)}::date AND source_title = ${title} ORDER BY id DESC LIMIT 1`)[0];
  const spec = tabSpecFor(tabName);
  const key = spec.key;
  const known = snap?.tabs?.[key];
  const last = snap ? (await prisma.$queryRaw<{ n: number | null; block: string | null }[]>`
    SELECT max(row_no)::int AS n, (SELECT block FROM laser_purchase_rows WHERE snapshot_id = ${snap.id} AND tab = ${key} ORDER BY row_no DESC LIMIT 1) AS block
    FROM laser_purchase_rows WHERE snapshot_id = ${snap.id} AND tab = ${key}`)[0] : null;
  const start = Number.isInteger(Number(input.startRow)) && Number(input.startRow) > 0 ? Number(input.startRow) : last?.n ? last.n + 1 : spec.raw ? 1 : 2;
  // Header: as posted, else the one saved on the snapshot for this tab.
  const head: Cell[] | undefined = header ? header.map((h) => cellOf(h)) : known?.cols?.map((c) => c.name);
  if (!spec.raw && !head?.length) throw new UserError(`header missing for ${tabName} (send "header" with the first batch, or rows as objects).`);
  const continued = !!last?.n && start > last.n;
  const plan = planTab(tabName, cells, start, { header: spec.raw ? undefined : head, block: continued ? last?.block ?? null : null, continued });
  const { idx } = await loadPoIndex();
  const stats = mapStats(plan.records, idx);
  const res = { snapshotId: snap?.id ?? null, snapshotDate, tab: plan.spec.sheet, tabKey: key, rowsIn: rowsIn.length, rows: plan.records.length, firstRow: start, inserted: 0, skipped: 0, pos: stats.pos, ceebuildPos: stats.mapped, notMapped: stats.ambiguous, dryRun: dry, headerNotes: plan.headerNotes };
  if (dry) return res;

  if (!snap) {
    const id = (await prisma.$queryRaw<{ id: number }[]>`
      INSERT INTO laser_purchase_snapshots (source, source_title, snapshot_date, loaded_by, note) VALUES ('N8N', ${title}, ${new Date(`${snapshotDate}T00:00:00Z`)}::date, ${byName}, 'Loaded by n8n in batches per tab') RETURNING id`)[0].id;
    snap = { id, tabs: {} };
    await prisma.editLog.create({ data: { tableName: 'laser_purchase_snapshots', recordId: id, fieldName: 'loaded', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ source: 'N8N', title, snapshotDate }), userName: byName } });
  }
  if (!known) await prisma.$executeRaw`UPDATE laser_purchase_snapshots SET tabs = tabs || jsonb_build_object(${key}::text, ${JSON.stringify(tabMeta(plan))}::jsonb) WHERE id = ${snap.id}`;
  const inserted = await insertRows(prisma, snap.id, key, plan.records, (v) => mapPo(v, idx));
  await prisma.$executeRaw`
    UPDATE laser_purchase_snapshots s SET row_counts = s.row_counts || jsonb_build_object(${key}::text, (SELECT count(*) FROM laser_purchase_rows r WHERE r.snapshot_id = s.id AND r.tab = ${key})),
      tabs = CASE WHEN s.tabs ? ${key} THEN jsonb_set(s.tabs, ARRAY[${key}::text, 'rows'], to_jsonb((SELECT count(*) FROM laser_purchase_rows r WHERE r.snapshot_id = s.id AND r.tab = ${key}))) ELSE s.tabs END
    WHERE s.id = ${snap.id}`;
  return { ...res, snapshotId: snap.id, inserted, skipped: plan.records.length - inserted };
}

// ------------------------------------------------------------------ page reads

export interface LpSnapshot {
  id: number;
  source: 'FILE' | 'N8N' | 'GSHEET';
  sourceTitle: string;
  snapshotDate: string;
  fileName: string | null;
  loadedAt: string;
  loadedBy: string | null;
  rowCounts: Record<string, number>;
  tabs: Record<string, LpTabMeta>;
  note: string | null;
}

export async function lpSnapshots(): Promise<{ ready: boolean; snapshots: LpSnapshot[] }> {
  if (!(await lpTablesReady())) return { ready: false, snapshots: [] };
  const r = await prisma.$queryRaw<{ id: number; source: LpSnapshot['source']; source_title: string; snapshot_date: Date; file_name: string | null; loaded_at: Date; loaded_by: string | null; row_counts: Record<string, number>; tabs: Record<string, LpTabMeta>; note: string | null }[]>`
    SELECT id, source, source_title, snapshot_date, file_name, loaded_at, loaded_by, row_counts, tabs, note FROM laser_purchase_snapshots ORDER BY snapshot_date DESC, id DESC`;
  return {
    ready: true,
    snapshots: r.map((x) => ({ id: x.id, source: x.source, sourceTitle: x.source_title, snapshotDate: x.snapshot_date.toISOString().slice(0, 10), fileName: x.file_name, loadedAt: x.loaded_at.toISOString(), loadedBy: x.loaded_by, rowCounts: x.row_counts ?? {}, tabs: x.tabs ?? {}, note: x.note })),
  };
}

export interface LpFilter {
  q?: string | null;
  po?: string | null;
  item?: string | null;
  party?: string | null;
  block?: string | null;
  /** Tile filter: ceebuild = rows of POs mapped to an app order; v:<letter> = rows with a value in that column. */
  f?: string | null;
}

const like = (s: string) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
const dataKey = (c: Pick<LpCol, 'letter' | 'name'>) => `${c.letter}:${c.name}`;

function whereOf(snapshotId: number, tab: string, meta: LpTabMeta | undefined, f: LpFilter): Prisma.Sql {
  const parts: Prisma.Sql[] = [sql`snapshot_id = ${snapshotId}`, sql`tab = ${tab}`];
  if (f.q) parts.push(sql`EXISTS (SELECT 1 FROM jsonb_each_text(data) e WHERE e.value ILIKE ${like(f.q)})`);
  if (f.po) parts.push(sql`(vrno ILIKE ${like(f.po)} OR vrno_key LIKE ${like(poNoKey(f.po) || f.po)})`);
  if (f.item) parts.push(sql`(item_code ILIKE ${like(f.item)} OR item_name ILIKE ${like(f.item)})`);
  if (f.party) parts.push(sql`party ILIKE ${like(f.party)}`);
  if (f.block) parts.push(sql`block = ${f.block}`);
  if (f.f === 'ceebuild') parts.push(sql`order_id IS NOT NULL`);
  const col = f.f?.startsWith('v:') ? meta?.cols.find((c) => c.value && c.letter === f.f!.slice(2)) : undefined;
  if (col) parts.push(sql`jsonb_typeof(data -> ${dataKey(col)}) = 'number' AND (data ->> ${dataKey(col)})::numeric <> 0`);
  return Prisma.join(parts, ' AND ');
}

export interface LpAgg {
  rows: number;
  pos: number;
  items: number;
  parties: number;
  mappedPos: number;
  mappedRows: number;
  /** Sum per value column letter (null = no number in it). */
  sums: Record<string, number | null>;
  mappedSums: Record<string, number | null>;
}

/** Counts and value sums of a tab (with a filter), in SQL. */
export async function lpAggregate(snapshotId: number, tab: string, meta: LpTabMeta | undefined, f: LpFilter = {}): Promise<LpAgg> {
  const vals = (meta?.cols ?? []).filter((c) => c.value);
  const num = (c: (typeof vals)[number], mappedOnly: boolean) =>
    sql`sum(CASE WHEN ${mappedOnly ? sql`order_id IS NOT NULL AND ` : sql``}jsonb_typeof(data -> ${dataKey(c)}) = 'number' THEN (data ->> ${dataKey(c)})::numeric END)::float8`;
  const extra = vals.flatMap((c, i) => [sql`${num(c, false)} AS ${Prisma.raw(`s${i}`)}`, sql`${num(c, true)} AS ${Prisma.raw(`m${i}`)}`]);
  const r = (
    await prisma.$queryRaw<Record<string, number | null>[]>(sql`
      SELECT count(*)::int AS rows, count(DISTINCT vrno_key)::int AS pos, count(DISTINCT item_code)::int AS items, count(DISTINCT party)::int AS parties,
        count(DISTINCT CASE WHEN order_id IS NOT NULL THEN vrno_key END)::int AS mapped_pos, (count(*) FILTER (WHERE order_id IS NOT NULL))::int AS mapped_rows
        ${extra.length ? sql`, ${Prisma.join(extra)}` : sql``}
      FROM laser_purchase_rows WHERE ${whereOf(snapshotId, tab, meta, f)}`)
  )[0];
  const sums: Record<string, number | null> = {};
  const mappedSums: Record<string, number | null> = {};
  vals.forEach((c, i) => {
    sums[c.letter] = r?.[`s${i}`] ?? null;
    mappedSums[c.letter] = r?.[`m${i}`] ?? null;
  });
  return { rows: Number(r?.rows ?? 0), pos: Number(r?.pos ?? 0), items: Number(r?.items ?? 0), parties: Number(r?.parties ?? 0), mappedPos: Number(r?.mapped_pos ?? 0), mappedRows: Number(r?.mapped_rows ?? 0), sums, mappedSums };
}

export interface LpRow {
  id: number;
  rowNo: number;
  block: string | null;
  data: Record<string, Cell>;
  vrno: string | null;
  orderId: number | null;
  orderPo: string | null;
  mapBasis: string | null;
}

/** Rows of a tab in sheet order (a page of them). */
export async function lpRows(snapshotId: number, tab: string, meta: LpTabMeta | undefined, f: LpFilter, offset: number, limit: number): Promise<LpRow[]> {
  const r = await prisma.$queryRaw<{ id: bigint; row_no: number; block: string | null; data: Record<string, Cell>; vrno: string | null; order_id: number | null; po_number: string | null; map_basis: string | null }[]>(sql`
    SELECT r.id, r.row_no, r.block, r.data, r.vrno, r.order_id, o.po_number, r.map_basis
    FROM laser_purchase_rows r LEFT JOIN orders o ON o.id = r.order_id
    WHERE r.id IN (SELECT id FROM laser_purchase_rows WHERE ${whereOf(snapshotId, tab, meta, f)})
    ORDER BY r.row_no LIMIT ${limit} OFFSET ${offset}`);
  return r.map((x) => ({ id: Number(x.id), rowNo: x.row_no, block: x.block, data: x.data ?? {}, vrno: x.vrno, orderId: x.order_id, orderPo: x.po_number, mapBasis: x.map_basis }));
}

/** Block titles of a raw tab with their row counts (Summaries & lists filter). */
export async function lpBlocks(snapshotId: number, tab: string): Promise<{ block: string; n: number }[]> {
  const r = await prisma.$queryRaw<{ block: string; n: number; first: number }[]>`
    SELECT block, count(*)::int AS n, min(row_no)::int AS first FROM laser_purchase_rows WHERE snapshot_id = ${snapshotId} AND tab = ${tab} AND block IS NOT NULL GROUP BY block ORDER BY first`;
  return r.map((x) => ({ block: x.block, n: x.n }));
}
