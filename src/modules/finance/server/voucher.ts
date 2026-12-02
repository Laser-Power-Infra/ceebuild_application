import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { TALLY_REPORTS, reportDateCol, reportKeys } from '@/lib/finance/tally';

// Drill-down to the Tally voucher behind a finance figure (read-only view of the tl_* rows).

const sql = Prisma.sql;
const TABLES = Object.fromEntries(Object.values(TALLY_REPORTS).map((r) => [r.table, r]));

const plain = (row: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(row).map(([k, v]) => [k, typeof v === 'bigint' ? String(v) : v instanceof Date ? v.toISOString().slice(0, 10) : v instanceof Prisma.Decimal ? v.toNumber() : v]),
  ) as Record<string, string | number | boolean | null | Record<string, unknown>>;

/** One Tally row (and, for vouchers, every line of the same voucher GUID), or the latest rows matching a search. */
export async function getTallyRows(table: string, opts: { id?: string | null; q?: string | null }) {
  const def = TABLES[table] ?? TALLY_REPORTS[table.toUpperCase()];
  if (!def) throw new UserError('Unknown Tally table.');
  const t = Prisma.raw(def.table);
  const dc = reportDateCol(def);
  const order = Prisma.raw(def.kind === 'VOUCHER' ? 'voucher_date DESC, guid, line_no' : [...(dc ? [`${dc} DESC`] : []), ...reportKeys(def).filter((k) => k !== dc)].join(', '));
  let rows: Record<string, unknown>[];
  if (opts.id && /^\d+$/.test(opts.id)) {
    rows =
      def.kind === 'VOUCHER'
        ? await prisma.$queryRaw(sql`SELECT * FROM ${t} WHERE guid = (SELECT guid FROM ${t} WHERE id = ${BigInt(opts.id)}) ORDER BY line_no`)
        : await prisma.$queryRaw(sql`SELECT * FROM ${t} WHERE id = ${BigInt(opts.id)}`);
  } else {
    const q = `%${String(opts.q ?? '').trim()}%`;
    const text = Prisma.raw(def.kind === 'VOUCHER' ? "coalesce(voucher_no,'') || ' ' || coalesce(guid,'') || ' ' || coalesce(raw::text,'')" : "coalesce(raw::text,'')");
    rows = await prisma.$queryRaw(sql`SELECT * FROM ${t} WHERE ${text} ILIKE ${q} ORDER BY ${order} LIMIT 200`);
  }
  return { code: def.code, label: def.label, table: def.table, rows: rows.map(plain) };
}
