import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { fetchFacet, fetchPage, plain, type TableSpec } from '@/lib/serverTable';
import type { TablePage, TableQuery } from '@/components/data-table/types';
import { rowIsBoughtOut } from '@/lib/bom/scope';
import { FLAGS, SCOPE_FILTERS, type FlagKey, type PieceRow, type PiecesMeta, type ScopeFilterKey } from '../columns';

const sql = Prisma.sql;

const numField = (col: string) => ({
  text: sql`${Prisma.raw(`p.${col}`)}::text`,
  raw: sql`${Prisma.raw(`p.${col}`)}::float`,
  kind: 'number' as const,
  searchable: false,
});

// Rule 225: a row removed (not in PO scope) stays listed with Restore but never counts – not in the BOM weight and its
// flags are not open issues.
const ANY_FLAG = sql`(NOT p.scope_removed AND (${Prisma.join(FLAGS.map((f) => Prisma.raw(`p.${f.column}`)), ' OR ')}))`;
const LIVE = sql`NOT p.scope_removed`;
const SCOPE_SQL: Record<ScopeFilterKey, Prisma.Sql> = {
  removed: sql`p.scope_removed`,
  client: sql`(NOT p.scope_removed AND p.client_supply)`,
  check: sql`(NOT p.scope_removed AND p.scope_check IS NOT NULL)`,
  switched: sql`(p.raw ->> 'fabOverride') IS NOT NULL`,
};

const piecesSpec = (uploadId: number): TableSpec => ({
  from: sql`bom_pieces p`,
  scope: sql`p.upload_id = ${uploadId}`,
  fallbackOrder: sql`p.row_no ASC, p.id ASC`,
  fields: {
    id: { text: sql`p.id::text`, raw: sql`p.id`, kind: 'number', searchable: false },
    rowNo: { text: sql`p.row_no::text`, raw: sql`p.row_no`, kind: 'number', searchable: false },
    markNo: { text: sql`p.mark_no`, kind: 'text' },
    partNo: { text: sql`p.part_no`, kind: 'text' },
    description: { text: sql`p.description`, kind: 'text' },
    section: { text: sql`p.section`, kind: 'text' },
    lengthMm: { text: sql`p.length_mm::text`, raw: sql`p.length_mm`, kind: 'number' },
    qtyPerSet: numField('qty_per_set'),
    sets: numField('sets'),
    totalQty: numField('total_qty'),
    kgPerM: numField('kg_per_m'),
    unitWtKg: numField('unit_wt_kg'),
    totalWtKg: numField('total_wt_kg'),
    flagged: { text: sql`(CASE WHEN ${ANY_FLAG} THEN 'Yes' ELSE 'No' END)`, raw: ANY_FLAG, kind: 'boolean', searchable: false },
    issues: { text: sql`p.issues`, kind: 'text' },
    saleItem: { text: sql`(p.raw ->> 'Sale item')`, kind: 'text' },
    scopeRemoved: { text: sql`(CASE WHEN p.scope_removed THEN 'Yes' ELSE 'No' END)`, raw: sql`p.scope_removed`, kind: 'boolean', searchable: false },
    clientSupply: { text: sql`(CASE WHEN p.client_supply THEN 'Yes' ELSE 'No' END)`, raw: sql`p.client_supply`, kind: 'boolean', searchable: false },
    fabOverride: { text: sql`(p.raw ->> 'fabOverride')`, kind: 'text', searchable: false },
    scopeNote: { text: sql`p.scope_note`, kind: 'text' },
    scopeBy: { text: sql`p.scope_by_name`, kind: 'text', searchable: false },
    scopeAt: { text: sql`to_char(p.scope_at AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI')`, kind: 'text', searchable: false },
    scopeCheck: { text: sql`p.scope_check`, kind: 'text' },
    scope: {
      text: sql`concat_ws(' · ', CASE WHEN p.scope_removed THEN 'Removed – not in PO scope' WHEN p.client_supply THEN 'Client supply' END,
        CASE p.raw ->> 'fabOverride' WHEN 'FABRICATED' THEN 'Switched to fabricated' WHEN 'BOUGHT_OUT' THEN 'Switched to bought-out' END,
        CASE WHEN p.scope_check IS NOT NULL AND NOT p.scope_removed THEN 'Scope check – not in PO BOQ' END)`,
      kind: 'text',
    },
  },
});

/** "flag" quick filter from the KPI tiles: one flag key, or "any"; "scope": removed / client / check / switched. */
function flagPredicate(query: TableQuery): Prisma.Sql[] {
  const out: Prisma.Sql[] = [];
  const flag = String(query.extra?.flag ?? '');
  if (flag === 'any') out.push(ANY_FLAG);
  const f = FLAGS.find((x) => x.key === flag);
  if (f) out.push(sql`(NOT p.scope_removed AND ${Prisma.raw(`p.${f.column}`)})`);
  const scope = String(query.extra?.scope ?? '') as ScopeFilterKey;
  if (SCOPE_FILTERS.some((s) => s.key === scope)) out.push(SCOPE_SQL[scope]);
  return out;
}

const AGG = sql`count(*)::int AS total, coalesce(sum(p.total_wt_kg) FILTER (WHERE ${LIVE}), 0)::float AS "totalWtKg",
  count(*) FILTER (WHERE ${ANY_FLAG})::int AS flagged,
  ${Prisma.join(FLAGS.map((f) => sql`count(*) FILTER (WHERE NOT p.scope_removed AND ${Prisma.raw(`p.${f.column}`)})::int AS ${Prisma.raw(`"${f.key}"`)}`), ', ')},
  ${Prisma.join(SCOPE_FILTERS.map((s) => sql`count(*) FILTER (WHERE ${SCOPE_SQL[s.key]})::int AS ${Prisma.raw(`"scope_${s.key}"`)}`), ', ')},
  coalesce(sum(p.total_wt_kg) FILTER (WHERE ${SCOPE_SQL.client}), 0)::float AS "clientWtKg",
  coalesce(sum(p.total_wt_kg) FILTER (WHERE ${SCOPE_SQL.removed}), 0)::float AS "removedWtKg"`;

export async function listPieces(uploadId: number, query: TableQuery): Promise<TablePage<PieceRow, PiecesMeta>> {
  const spec = piecesSpec(uploadId);
  // Flag / scope counts ignore the tile toggles so every tile keeps its number.
  const [{ rows, agg }, counts] = await Promise.all([
    fetchPage<PieceRow, { total: number; totalWtKg: number; flagged: number }>(spec, query, sql`count(*)::int AS total,
      coalesce(sum(p.total_wt_kg) FILTER (WHERE ${LIVE}), 0)::float AS "totalWtKg", count(*) FILTER (WHERE ${ANY_FLAG})::int AS flagged`, flagPredicate(query)),
    fetchPage<never, { total: number; clientWtKg: number; removedWtKg: number } & Record<string, number>>(spec, { ...query, page: 1, pageSize: 1 }, AGG),
  ]);
  const flagCounts = Object.fromEntries(FLAGS.map((f) => [f.key, counts.agg[f.key] ?? 0])) as Record<FlagKey, number>;
  const scopeCounts = Object.fromEntries(SCOPE_FILTERS.map((s) => [s.key, counts.agg[`scope_${s.key}`] ?? 0])) as Record<ScopeFilterKey, number>;
  // Bought-out today (stored switch first, else the BOM's own wording / mark) – the row menu offers the other way.
  const out = plain(rows);
  const facts = out.length ? await prisma.bomPiece.findMany({ where: { id: { in: out.map((r) => r.id) } }, select: { id: true, markNo: true, section: true, totalWtKg: true, raw: true } }) : [];
  const bo = new Map(facts.map((f) => [f.id, rowIsBoughtOut({ markNo: f.markNo, section: f.section, totalWtKg: f.totalWtKg === null ? null : f.totalWtKg.toNumber(), raw: f.raw })]));
  for (const r of out) r.boughtOut = bo.get(r.id) ?? false;
  return { rows: out, total: agg.total, meta: { totalWtKg: agg.totalWtKg, flagged: agg.flagged, flagCounts, scopeCounts, clientWtKg: counts.agg.clientWtKg ?? 0, removedWtKg: counts.agg.removedWtKg ?? 0 } };
}

export const listPiecesFacet = (uploadId: number, key: string, query: TableQuery) =>
  fetchFacet(piecesSpec(uploadId), key, query, flagPredicate(query));

export interface UploadSummary {
  id: number;
  fileName: string;
  sheetName: string | null;
  archived: boolean;
  status: 'DRAFT' | 'CORRECT';
  rowCount: number;
  uploadedById: number | null;
  uploadedByName: string | null;
  createdAt: string;
  confirmedByName: string | null;
  confirmedAt: string | null;
  overrideNote: string | null;
  flagged: number;
  totalWtKg: number;
  sectionMasterCount: number;
  previousUploads: number;
  /** Rule 225: rows removed (not in PO scope), client supply, scope-check flags (not removed). */
  removed: number;
  clientSupply: number;
  scopeCheck: number;
}

/** The order's current BOM (latest upload) with its headline numbers, or null if none yet. */
export async function currentUpload(orderId: number): Promise<UploadSummary | null> {
  const [u, sectionMasterCount] = await Promise.all([
    prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' } }),
    prisma.sectionMaster.count({ where: { approved: true } }),
  ]);
  if (!u) return null;
  const [stats] = await prisma.$queryRaw<{ flagged: number; wt: number; removed: number; client: number; checks: number }[]>(sql`SELECT
      count(*) FILTER (WHERE ${ANY_FLAG})::int AS flagged, coalesce(sum(p.total_wt_kg) FILTER (WHERE ${LIVE}), 0)::float AS wt,
      count(*) FILTER (WHERE ${SCOPE_SQL.removed})::int AS removed, count(*) FILTER (WHERE ${SCOPE_SQL.client})::int AS client,
      count(*) FILTER (WHERE ${SCOPE_SQL.check})::int AS checks
    FROM bom_pieces p WHERE p.upload_id = ${u.id}`);
  const previousUploads = await prisma.bomUpload.count({ where: { orderId, id: { lt: u.id } } });
  return {
    id: u.id,
    fileName: u.fileName,
    sheetName: u.sheetName,
    archived: !!u.s3Key,
    status: u.status === 'CORRECT' ? 'CORRECT' : 'DRAFT',
    rowCount: u.rowCount,
    uploadedById: u.uploadedById,
    uploadedByName: u.uploadedByName,
    createdAt: u.createdAt.toISOString(),
    confirmedByName: u.confirmedByName,
    confirmedAt: u.confirmedAt?.toISOString() ?? null,
    overrideNote: u.overrideNote,
    flagged: stats.flagged,
    totalWtKg: stats.wt,
    sectionMasterCount,
    previousUploads,
    removed: stats.removed,
    clientSupply: stats.client,
    scopeCheck: stats.checks,
  };
}
