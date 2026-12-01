// DB side of the planning register clean-up (Puja 01-12-2026), shared by scripts/legacy_clean_planning.ts
// and the register importer. Only flags are written (lg_row_flags.excluded_reason / duplicate_of – lg_row
// itself is read-only – and register_lines.duplicate_of_id): no legacy or register row is changed or deleted.

import type { PrismaClient } from '@prisma/client';
import { findDuplicates, headerIndex, planningDupKey, s4Exclusion } from './planningClean';

type Db = Pick<PrismaClient, '$queryRawUnsafe' | '$executeRawUnsafe'>;

export const S4_TABLE = 'lg_planning_bom';

async function s4Source(db: Db) {
  const [src] = await db.$queryRawUnsafe<{ id: number; header: string[] }[]>(`SELECT id, header FROM lg_source WHERE legacy_table = $1`, S4_TABLE);
  return src ?? null;
}

/** Exclusion reason per loaded S4 row (formula residue / no planning no). */
export async function s4Exclusions(db: Db) {
  const src = await s4Source(db);
  if (!src) return { sourceId: null, rows: [] as { id: bigint; row: number; reason: string | null; current: string | null }[] };
  const rows = await db.$queryRawUnsafe<{ id: bigint; source_row: number; vals: string[]; excluded_reason: string | null }[]>(
    `SELECT r.id, r.source_row, r.vals, f.excluded_reason FROM lg_row r LEFT JOIN lg_row_flags f ON f.lg_row_id = r.id WHERE r.source_id = $1 ORDER BY r.source_row`,
    src.id,
  );
  return { sourceId: src.id, rows: rows.map((r) => ({ id: r.id, row: r.source_row, reason: s4Exclusion(src.header, r.vals), current: r.excluded_reason })) };
}

/** Repeated S4 lines among the rows that are not excluded: lg_row id -> kept lg_row id. */
export async function s4Duplicates(db: Db) {
  const src = await s4Source(db);
  if (!src) return new Map<bigint, bigint>();
  const h = src.header;
  const ix = {
    plan: headerIndex(h, 'PLANING NO', true),
    po: headerIndex(h, 'PARTY PO NO'),
    mark: headerIndex(h, 'Drg Mark No'),
    item: headerIndex(h, 'Item Description'),
    member: headerIndex(h, 'Member Description'),
    section: headerIndex(h, 'Section'),
    len: headerIndex(h, 'Length mm'),
    qps: headerIndex(h, 'Unit Qty per Str'),
    sets: headerIndex(h, 'NO OF SET REQUIRED'),
    nos: headerIndex(h, 'PRODUCTION REQUIREMENT_QTY_NOS'),
  };
  const rows = await db.$queryRawUnsafe<{ id: bigint; vals: string[] }[]>(
    `SELECT r.id, r.vals FROM lg_row r LEFT JOIN lg_row_flags f ON f.lg_row_id = r.id WHERE r.source_id = $1 AND f.excluded_reason IS NULL ORDER BY r.source_row`,
    src.id,
  );
  const v = (r: { vals: string[] }, i: number) => (i < 0 ? null : (r.vals[i] ?? null));
  return findDuplicates(rows, (r) =>
    planningDupKey({
      planningNo: v(r, ix.plan),
      poNumber: v(r, ix.po),
      markNo: v(r, ix.mark),
      item: v(r, ix.item),
      member: v(r, ix.member),
      section: v(r, ix.section),
      lengthMm: v(r, ix.len),
      qtyPerSet: v(r, ix.qps),
      sets: v(r, ix.sets),
      reqNos: v(r, ix.nos),
    }),
  );
}

/** Repeated migrated register lines (commit 8b2b3b3): register_lines id -> kept id. */
export async function registerDuplicates(db: Db) {
  const rows = await db.$queryRawUnsafe<
    { id: number; planning_no: string; po_number: string; mark_no: string | null; item_description: string | null; member_description: string | null; section: string | null; length_mm: string | null; qty_per_set: string | null; sets_required: string | null; req_nos: string | null; combined_req_nos: string | null }[]
  >(
    `SELECT l.id, p.planning_no, l.po_number, l.mark_no, l.item_description, l.member_description, coalesce(l.section_key, l.section) AS section,
       l.length_mm::text, l.qty_per_set::text, l.sets_required::text, l.req_nos::text, l.combined_req_nos::text
     FROM register_lines l JOIN register_planning_lots p ON p.id = l.lot_id
     ORDER BY l.source, l.sheet_row, l.split_index, l.id`,
  );
  return findDuplicates(rows, (r) =>
    planningDupKey({
      planningNo: r.planning_no,
      poNumber: r.po_number,
      markNo: r.mark_no,
      item: r.item_description,
      member: r.member_description,
      section: r.section,
      lengthMm: r.length_mm,
      qtyPerSet: r.qty_per_set,
      sets: r.sets_required,
      reqNos: r.req_nos ?? r.combined_req_nos,
    }),
  );
}

/** Write register_lines.duplicate_of_id (set for duplicates, cleared for the rest). Returns the count. */
export async function applyRegisterDuplicates(db: Db) {
  const dup = await registerDuplicates(db);
  const ids = [...dup.keys()];
  const kept = ids.map((i) => dup.get(i)!);
  await db.$executeRawUnsafe(`UPDATE register_lines SET duplicate_of_id = NULL WHERE duplicate_of_id IS NOT NULL AND NOT (id = ANY($1::int[]))`, ids);
  if (ids.length)
    await db.$executeRawUnsafe(
      `UPDATE register_lines l SET duplicate_of_id = x.k FROM unnest($1::int[], $2::int[]) AS x(i, k) WHERE l.id = x.i AND l.duplicate_of_id IS DISTINCT FROM x.k`,
      ids,
      kept,
    );
  return dup;
}

/** Upsert lg_row_flags for one source: excluded_reason per row (null = kept) and duplicate_of. */
export async function writeRowFlags(db: Db, sourceId: number, flags: { id: bigint | string; excludedReason?: string | null; duplicateOf?: bigint | string | null }[], setBy: string, field: 'excluded_reason' | 'duplicate_of') {
  const ids = flags.map((f) => String(f.id));
  const vals = flags.map((f) => (field === 'excluded_reason' ? (f.excludedReason ?? null) : f.duplicateOf == null ? null : String(f.duplicateOf)));
  // Clear the field on rows of this source not in the list, then set it for the listed rows.
  await db.$executeRawUnsafe(`UPDATE lg_row_flags SET ${field} = NULL, updated_at = now(), set_by = $3 WHERE source_id = $1 AND ${field} IS NOT NULL AND NOT (lg_row_id = ANY($2::bigint[]))`, sourceId, ids, setBy);
  if (!ids.length) return 0;
  const cast = field === 'duplicate_of' ? 'bigint' : 'text';
  return db.$executeRawUnsafe(
    `INSERT INTO lg_row_flags (lg_row_id, source_id, ${field}, set_by) SELECT x.i, $1, x.v, $4 FROM unnest($2::bigint[], $3::${cast}[]) AS x(i, v)
     ON CONFLICT (lg_row_id) DO UPDATE SET ${field} = EXCLUDED.${field}, set_by = EXCLUDED.set_by, updated_at = now() WHERE lg_row_flags.${field} IS DISTINCT FROM EXCLUDED.${field}`,
    sourceId,
    ids,
    vals,
    setBy,
  );
}
