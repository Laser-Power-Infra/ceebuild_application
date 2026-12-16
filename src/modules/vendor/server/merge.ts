import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { mergeCandidates, quoteIdent, vendorGaps, type VendorGap } from '@/lib/vendor/merge';

// Vendor master clean-up (Puja 06-12-2026, fix list item 20): merge candidates (suggestions only), a preview of every
// reference to the merged vendor, the Admin's merge (references re-pointed, logged, the merged vendor kept inactive
// as "merged into …") and Undo per merge. References are found from the database's own foreign keys to
// party_master, so a new table is covered without a code change. Tables: vendor_merges, vendor_merge_dismissed
// (migration 20261211140000; until it is applied the screen shows the candidates and the merge is refused).

const sql = Prisma.sql;
type Tx = Prisma.TransactionClient;
const dmy = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('-');
const SELF_TABLES = new Set(['vendor_merges', 'vendor_merge_dismissed']);
/** Blank fields of the kept vendor filled from the merged one (recorded for Undo). */
const FILL_FIELDS = ['gstNo', 'panNo', 'mobile', 'whatsapp', 'emailPo', 'emailQuality', 'contactPerson', 'state', 'address', 'factoryAddress'] as const;

export interface VendorRef {
  table: string;
  column: string;
  pk: string | null;
  rows: number;
}
export interface MergeVendorView {
  id: number;
  code: string | null;
  name: string;
  types: string[];
  gaps: VendorGap[];
  gstNo: string | null;
  mobile: string | null;
}

async function tablesReady(db: Tx | typeof prisma = prisma) {
  const r = await db.$queryRaw<{ ok: boolean }[]>(sql`SELECT to_regclass('vendor_merges') IS NOT NULL AND to_regclass('vendor_merge_dismissed') IS NOT NULL AS ok`).catch(() => [{ ok: false }]);
  return !!r[0]?.ok;
}

/** Vendors merged into another (open merges): hidden from the vendor list and pickers. */
export async function mergedVendorIds(): Promise<Set<number>> {
  const rows = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT merged_id AS id FROM vendor_merges WHERE undone_at IS NULL`).catch(() => []);
  return new Set(rows.map((r) => r.id));
}

/** Every single-column foreign key to party_master (table, column, primary key). */
async function partyRefs(db: Tx | typeof prisma): Promise<{ table: string; column: string; pk: string | null }[]> {
  const rows = await db.$queryRaw<{ tbl: string; col: string; pk: string | null }[]>(sql`
    SELECT c.conrelid::regclass::text AS tbl, a.attname AS col,
      (SELECT CASE WHEN count(*) = 1 THEN max(pa.attname) END FROM pg_index i JOIN pg_attribute pa ON pa.attrelid = i.indrelid AND pa.attnum = ANY(i.indkey)
        WHERE i.indrelid = c.conrelid AND i.indisprimary) AS pk
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confrelid = 'party_master'::regclass AND array_length(c.conkey, 1) = 1
    ORDER BY 1, 2`);
  return rows.filter((r) => !SELF_TABLES.has(r.tbl.replace(/^public\./, '').replace(/"/g, ''))).map((r) => ({ table: r.tbl, column: r.col, pk: r.pk }));
}

const viewOf = (v: { id: number; vendorCode: string | null; name: string; vendorTypes: string[]; gstNo: string | null; mobile: string | null; whatsapp: string | null }): MergeVendorView => ({
  id: v.id,
  code: v.vendorCode,
  name: v.name,
  types: v.vendorTypes,
  gaps: vendorGaps(v),
  gstNo: v.gstNo,
  mobile: v.mobile,
});

/** Candidates (suggestions only) + past merges. */
export async function vendorMergeOverview() {
  const [vendors, merged, ready] = await Promise.all([
    prisma.partyMaster.findMany({ where: { vendorCode: { not: null } }, select: { id: true, vendorCode: true, name: true, vendorTypes: true, gstNo: true, mobile: true, whatsapp: true }, orderBy: { vendorCode: 'asc' } }),
    mergedVendorIds(),
    tablesReady(),
  ]);
  const dismissed = ready ? await prisma.$queryRaw<{ a: number; b: number }[]>(sql`SELECT a_id AS a, b_id AS b FROM vendor_merge_dismissed`).catch(() => []) : [];
  const live = vendors.filter((v) => !merged.has(v.id));
  const byId = new Map(live.map((v) => [v.id, v]));
  const cands = mergeCandidates(live, new Set(dismissed.map((d) => (d.a < d.b ? `${d.a}|${d.b}` : `${d.b}|${d.a}`))));
  const merges = ready
    ? await prisma.$queryRaw<{ id: number; keep_id: number; merged_id: number; keep_name: string; merged_name: string; reason: string | null; merged_by_name: string | null; merged_at: Date; undone_at: Date | null; undone_by_name: string | null; moved: unknown }[]>(sql`
        SELECT id, keep_id, merged_id, keep_name, merged_name, reason, merged_by_name, merged_at, undone_at, undone_by_name, moved FROM vendor_merges ORDER BY id DESC LIMIT 50`).catch(() => [])
    : [];
  return {
    ready,
    candidates: cands.map((c) => ({ a: viewOf(byId.get(c.a)!), b: viewOf(byId.get(c.b)!), why: c.why, keepId: c.keepId })),
    merges: merges.map((m) => ({
      id: m.id,
      keepId: m.keep_id,
      mergedId: m.merged_id,
      keepName: m.keep_name,
      mergedName: m.merged_name,
      reason: m.reason,
      by: m.merged_by_name,
      at: m.merged_at.toISOString(),
      undoneAt: m.undone_at?.toISOString() ?? null,
      undoneBy: m.undone_by_name,
      rowsMoved: (Array.isArray(m.moved) ? (m.moved as { ids?: unknown[] }[]) : []).reduce((s, x) => s + (x.ids?.length ?? 0), 0),
    })),
  };
}

async function loadPair(db: Tx | typeof prisma, keepId: number, mergedId: number) {
  if (keepId === mergedId) throw new UserError('Choose two different vendors.');
  const [keep, merged] = await Promise.all([db.partyMaster.findUnique({ where: { id: keepId } }), db.partyMaster.findUnique({ where: { id: mergedId } })]);
  if (!keep || !keep.vendorCode) throw new UserError('Vendor to keep not found in the vendor master.');
  if (!merged) throw new UserError('Vendor to merge not found.');
  return { keep, merged };
}

/** What a merge would change: rows per referencing table, aliases and the blank fields filled on the kept vendor. */
export async function vendorMergePreview(keepId: number, mergedId: number) {
  const { keep, merged } = await loadPair(prisma, keepId, mergedId);
  const open = await mergedVendorIds();
  if (open.has(keepId)) throw new UserError(`${keep.name} is itself merged into another vendor – keep that one instead.`);
  if (open.has(mergedId)) throw new UserError(`${merged.name} is already merged.`);
  const refs = await partyRefs(prisma);
  const counted: VendorRef[] = [];
  for (const r of refs) {
    const [c] = await prisma.$queryRaw<{ n: bigint }[]>(sql`SELECT count(*) AS n FROM ${Prisma.raw(quoteIdent(r.table))} WHERE ${Prisma.raw(quoteIdent(r.column))} = ${mergedId}`);
    if (Number(c?.n ?? 0) > 0) counted.push({ ...r, rows: Number(c.n) });
  }
  const k = keep as unknown as Record<string, unknown>;
  const m = merged as unknown as Record<string, unknown>;
  const fills = FILL_FIELDS.filter((f) => !String(k[f] ?? '').trim() && String(m[f] ?? '').trim()).map((f) => ({ field: f, value: String(m[f]) }));
  const addTypes = merged.vendorTypes.filter((t) => !keep.vendorTypes.includes(t));
  return {
    keep: viewOf(keep),
    merged: viewOf(merged),
    refs: counted,
    totalRows: counted.reduce((s, r) => s + r.rows, 0),
    notUndoable: counted.filter((r) => !r.pk).map((r) => `${r.table}.${r.column}`),
    fills,
    addTypes,
    ready: await tablesReady(),
  };
}

/**
 * Admin merge: every reference to the merged vendor is re-pointed to the kept one (row ids recorded for Undo);
 * a row that would break a unique rule stays on the merged vendor and is listed. The merged vendor is kept
 * (inactive, remark "merged into …"), its name becomes an old spelling of the kept vendor. All logged.
 */
export async function mergeVendors(keepId: number, mergedId: number, reasonIn: unknown, user: AuthUser) {
  const reason = String(reasonIn ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!reason) throw new UserError('Give the reason for the merge (e.g. "same firm – old spelling").');
  if (!(await tablesReady())) throw new UserError('The vendor merge table is not created yet (migration 20261211140000_vendor_merges – set up by the app on its next start).');
  const preview = await vendorMergePreview(keepId, mergedId);
  if (preview.notUndoable.length) throw new UserError(`Not merged: ${preview.notUndoable.join(', ')} has no single key, so the merge could not be undone. Ask IT.`);
  return prisma.$transaction(
    async (tx) => {
      const { keep, merged } = await loadPair(tx, keepId, mergedId);
      const refs = await partyRefs(tx);
      const moved: { table: string; column: string; pk: string; ids: string[]; skipped: string[] }[] = [];
      for (const r of refs) {
        if (!r.pk) continue;
        const T = Prisma.raw(quoteIdent(r.table));
        const C = Prisma.raw(quoteIdent(r.column));
        const P = Prisma.raw(quoteIdent(r.pk));
        const ids = (await tx.$queryRaw<{ id: string }[]>(sql`SELECT ${P}::text AS id FROM ${T} WHERE ${C} = ${mergedId}`)).map((x) => x.id);
        if (!ids.length) continue;
        const done: string[] = [];
        const skipped: string[] = [];
        await tx.$executeRawUnsafe('SAVEPOINT vm_all');
        try {
          await tx.$executeRaw(sql`UPDATE ${T} SET ${C} = ${keepId} WHERE ${C} = ${mergedId}`);
          await tx.$executeRawUnsafe('RELEASE SAVEPOINT vm_all');
          done.push(...ids);
        } catch {
          // A unique rule (e.g. one approved source per vendor + section): row by row, clashing rows stay.
          await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT vm_all');
          for (const id of ids) {
            await tx.$executeRawUnsafe('SAVEPOINT vm_row');
            try {
              await tx.$executeRaw(sql`UPDATE ${T} SET ${C} = ${keepId} WHERE ${P}::text = ${id}`);
              await tx.$executeRawUnsafe('RELEASE SAVEPOINT vm_row');
              done.push(id);
            } catch {
              await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT vm_row');
              skipped.push(id);
            }
          }
        }
        moved.push({ table: r.table, column: r.column, pk: r.pk, ids: done, skipped });
        await tx.editLog.create({
          data: { tableName: r.table.replace(/"/g, ''), recordId: keepId, fieldName: `${r.column} (vendor merge)`, oldValue: `${merged.vendorCode ?? ''} ${merged.name} (#${mergedId}) – ${ids.length} row(s)`, newValue: `${keep.vendorCode} ${keep.name} (#${keepId}) – moved ${done.length}${skipped.length ? `, kept ${skipped.length} (unique rule)` : ''}`, ...auditUser(user) },
        });
      }
      // The merged name becomes an old spelling of the kept vendor (aliases of the merged vendor moved above).
      const aliasesAdded: number[] = [];
      const has = await tx.partyAlias.findUnique({ where: { alias: merged.name } });
      if (!has) aliasesAdded.push((await tx.partyAlias.create({ data: { partyId: keepId, alias: merged.name, sources: ['VENDOR_MERGE'] } })).id);
      // Blank fields of the kept vendor from the merged one; vendor types added.
      const k = keep as unknown as Record<string, unknown>;
      const m = merged as unknown as Record<string, unknown>;
      const fill: Record<string, string> = {};
      for (const f of FILL_FIELDS) if (!String(k[f] ?? '').trim() && String(m[f] ?? '').trim()) fill[f] = String(m[f]);
      const addTypes = merged.vendorTypes.filter((t) => !keep.vendorTypes.includes(t));
      if (Object.keys(fill).length || addTypes.length) {
        await tx.partyMaster.update({ where: { id: keepId }, data: { ...fill, ...(addTypes.length ? { vendorTypes: [...keep.vendorTypes, ...addTypes] } : {}) } as Prisma.PartyMasterUpdateInput });
        for (const [f, v] of Object.entries(fill)) await tx.editLog.create({ data: { tableName: 'party_master', recordId: keepId, fieldName: f, oldValue: null, newValue: `${v} (from merged ${merged.name})`, ...auditUser(user) } });
        if (addTypes.length) await tx.editLog.create({ data: { tableName: 'party_master', recordId: keepId, fieldName: 'vendorTypes', oldValue: keep.vendorTypes.join(','), newValue: [...keep.vendorTypes, ...addTypes].join(','), ...auditUser(user) } });
      }
      const before = { active: merged.active, vendorStatus: merged.vendorStatus, vendorRemarks: merged.vendorRemarks, keepFilled: Object.keys(fill), keepTypesBefore: keep.vendorTypes };
      const [row] = await tx.$queryRaw<{ id: number }[]>(sql`
        INSERT INTO vendor_merges (keep_id, merged_id, keep_name, merged_name, reason, moved, aliases_added, merged_before, merged_by_name)
        VALUES (${keepId}, ${mergedId}, ${keep.name}, ${merged.name}, ${reason}, ${JSON.stringify(moved)}::jsonb, ${JSON.stringify(aliasesAdded)}::jsonb, ${JSON.stringify(before)}::jsonb, ${user.name})
        RETURNING id`);
      const remark = `Merged into ${keep.vendorCode} ${keep.name} on ${dmy(new Date())} (merge #${row.id}): ${reason}`;
      await tx.partyMaster.update({ where: { id: mergedId }, data: { active: false, vendorStatus: 'ON_HOLD', vendorRemarks: [remark, merged.vendorRemarks].filter(Boolean).join(' | ').slice(0, 1000) } });
      await tx.editLog.create({ data: { tableName: 'party_master', recordId: mergedId, fieldName: 'VENDOR MERGE', oldValue: JSON.stringify({ active: merged.active, vendorStatus: merged.vendorStatus }), newValue: remark, ...auditUser(user) } });
      return { mergeId: row.id, rowsMoved: moved.reduce((s, x) => s + x.ids.length, 0), rowsKept: moved.reduce((s, x) => s + x.skipped.length, 0) };
    },
    { timeout: 120_000 },
  );
}

/** Undo a merge: the recorded rows go back to the merged vendor, added aliases / filled fields removed, vendor active again. */
export async function undoVendorMerge(mergeId: number, user: AuthUser) {
  if (!(await tablesReady())) throw new UserError('The vendor merge table is not created yet.');
  return prisma.$transaction(
    async (tx) => {
      const [m] = await tx.$queryRaw<{ id: number; keep_id: number; merged_id: number; merged_name: string; moved: unknown; aliases_added: unknown; merged_before: unknown; undone_at: Date | null }[]>(sql`
        SELECT id, keep_id, merged_id, merged_name, moved, aliases_added, merged_before, undone_at FROM vendor_merges WHERE id = ${mergeId} FOR UPDATE`);
      if (!m) throw new UserError('Merge not found.');
      if (m.undone_at) throw new UserError('This merge is already undone.');
      const moved = (Array.isArray(m.moved) ? m.moved : []) as { table: string; column: string; pk: string; ids: string[] }[];
      let back = 0;
      for (const r of moved) {
        if (!r.ids?.length) continue;
        const T = Prisma.raw(quoteIdent(r.table));
        const C = Prisma.raw(quoteIdent(r.column));
        const P = Prisma.raw(quoteIdent(r.pk));
        back += await tx.$executeRaw(sql`UPDATE ${T} SET ${C} = ${m.merged_id} WHERE ${C} = ${m.keep_id} AND ${P}::text = ANY(${r.ids}::text[])`);
      }
      const aliases = (Array.isArray(m.aliases_added) ? m.aliases_added : []) as number[];
      if (aliases.length) await tx.partyAlias.deleteMany({ where: { id: { in: aliases.map(Number) }, partyId: m.keep_id } });
      const b = (m.merged_before ?? {}) as { active?: boolean; vendorStatus?: string; vendorRemarks?: string | null; keepFilled?: string[]; keepTypesBefore?: string[] };
      const clear: Record<string, null> = {};
      for (const f of b.keepFilled ?? []) if ((FILL_FIELDS as readonly string[]).includes(f)) clear[f] = null;
      await tx.partyMaster.update({ where: { id: m.keep_id }, data: { ...clear, ...(b.keepTypesBefore ? { vendorTypes: b.keepTypesBefore } : {}) } as Prisma.PartyMasterUpdateInput });
      await tx.partyMaster.update({ where: { id: m.merged_id }, data: { active: b.active ?? true, vendorStatus: b.vendorStatus ?? 'ACTIVE', vendorRemarks: b.vendorRemarks ?? null } });
      await tx.$executeRaw(sql`UPDATE vendor_merges SET undone_at = now(), undone_by_name = ${user.name} WHERE id = ${mergeId}`);
      await tx.editLog.create({ data: { tableName: 'vendor_merges', recordId: mergeId, fieldName: 'UNDO', oldValue: `merged ${m.merged_name} (#${m.merged_id}) into #${m.keep_id}`, newValue: `undone – ${back} row(s) back, ${aliases.length} alias(es) removed, ${Object.keys(clear).length} filled field(s) cleared`, ...auditUser(user) } });
      return { rowsBack: back };
    },
    { timeout: 120_000 },
  );
}

/** "Not the same firm": the pair is never suggested again. */
export async function dismissMergePair(aId: number, bId: number, reasonIn: unknown, user: AuthUser) {
  if (!(await tablesReady())) throw new UserError('The vendor merge table is not created yet.');
  const [a, b] = aId < bId ? [aId, bId] : [bId, aId];
  const reason = String(reasonIn ?? '').trim().slice(0, 300) || 'not the same firm';
  await prisma.$executeRaw(sql`INSERT INTO vendor_merge_dismissed (a_id, b_id, reason, by_name) VALUES (${a}, ${b}, ${reason}, ${user.name}) ON CONFLICT (a_id, b_id) DO NOTHING`);
  await prisma.editLog.create({ data: { tableName: 'vendor_merge_dismissed', recordId: a, fieldName: 'not same firm', oldValue: null, newValue: `#${a} / #${b}: ${reason}`, ...auditUser(user) } });
  return { ok: true };
}
