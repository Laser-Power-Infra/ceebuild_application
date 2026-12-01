import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { fetchFacet, fetchPage, plain, type TableSpec } from '@/lib/serverTable';
import type { TablePage, TableQuery } from '@/components/data-table/types';

const sql = Prisma.sql;

export interface ItemViewRow {
  id: number;
  itemCode: string;
  markNo: string;
  sectionLabel: string | null;
  lengthMm: number | null;
  description: string | null;
  stdKgPerM: number | null;
  stdUnitWt: number | null;
  legacyUnitWt: number | null;
  status: string;
  statusReason: string | null;
  altCodes: string;
  hasDrawing: string;
  links: number;
  confirmedBy: string | null;
}

const SPEC: TableSpec = {
  from: sql`item_master_std i LEFT JOIN LATERAL (SELECT count(*)::int AS n FROM item_legacy_links l WHERE l.item_id = i.id) k ON TRUE`,
  fallbackOrder: sql`i.item_code ASC`,
  fields: {
    id: { text: sql`i.id::text`, raw: sql`i.id`, kind: 'number', searchable: false },
    itemCode: { text: sql`i.item_code`, kind: 'text' },
    markNo: { text: sql`i.mark_no`, kind: 'text' },
    sectionLabel: { text: sql`coalesce(i.rm_type || ' ', '') || coalesce(i.section_label, '')`, kind: 'text' },
    lengthMm: { text: sql`coalesce(i.length_mm::text, i.length_raw)`, raw: sql`i.length_mm`, kind: 'number' },
    description: { text: sql`i.description`, kind: 'text' },
    stdKgPerM: { text: sql`i.std_kg_per_m::text`, raw: sql`i.std_kg_per_m`, kind: 'number', searchable: false },
    stdUnitWt: { text: sql`i.std_unit_wt_kg::text`, raw: sql`i.std_unit_wt_kg`, kind: 'number', searchable: false },
    legacyUnitWt: { text: sql`i.legacy_unit_wt_kg::text`, raw: sql`i.legacy_unit_wt_kg`, kind: 'number', searchable: false },
    status: { text: sql`i.status`, kind: 'text' },
    statusReason: { text: sql`i.status_reason`, kind: 'text' },
    altCodes: { text: sql`array_to_string(i.alt_codes, ', ')`, kind: 'text' },
    hasDrawing: { text: sql`(CASE WHEN i.has_drawing THEN 'Yes' ELSE 'No' END)`, kind: 'text', searchable: false },
    links: { text: sql`k.n::text`, raw: sql`k.n`, kind: 'number', searchable: false },
    confirmedBy: { text: sql`(i.confirmed_by || ' ' || to_char(i.confirmed_at AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY'))`, kind: 'text' },
  },
};

export async function listItems(query: TableQuery): Promise<TablePage<ItemViewRow>> {
  const { rows, agg } = await fetchPage<ItemViewRow, { total: number }>(SPEC, query, sql`count(*)::int AS total`);
  return { rows: plain(rows), total: agg.total };
}
export const listItemsFacet = (key: string, query: TableQuery) => fetchFacet(SPEC, key, query);

/** Admin confirms a "To verify" item (or sends it back). The unit weight stays calculated, never typed. */
export async function setItemStatus(id: number, value: string, user: AuthUser) {
  if (!['ACTIVE', 'TO_VERIFY'].includes(value)) throw new UserError('Status must be ACTIVE (confirmed) or TO_VERIFY.');
  return prisma.$transaction(async (tx) => {
    const row = await tx.itemMaster.findUnique({ where: { id } });
    if (!row) throw new UserError('Item not found.');
    if (row.status === 'NO_STD_WEIGHT') throw new UserError('This item has no standard weight: add its section / length first.');
    await tx.itemMaster.update({ where: { id }, data: { status: value, confirmedBy: value === 'ACTIVE' ? user.name : null, confirmedAt: value === 'ACTIVE' ? new Date() : null } });
    await tx.editLog.create({ data: { tableName: 'item_master', recordId: id, fieldName: 'status', oldValue: row.status, newValue: value, ...auditUser(user) } });
    return { id };
  });
}
