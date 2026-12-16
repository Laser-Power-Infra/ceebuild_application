import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { isAdminRole } from '@/lib/auth/session';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { restoreProblem } from '@/lib/exceptions/rules';
import { createApprovalRequest } from '@/modules/approvalRequests/server';

// Deleted stock entries (management 11-12-2026): deletes stay soft (row inactive, entry_deletes + edit_logs). The
// Stock "Deleted" tab lists them; Admin restores with a reason (factory: "Request restore" -> ENTRY_RESTORE approval).
// Restore is refused when the stock was re-entered or the row changed since the delete (restoreProblem). Nothing is
// deleted: the restore is a row in entry_restores (copy of the delete + who / why), the entry_deletes row is kept with
// ref_table "restored:<id>:rm_store_stock" so the entry can be deleted again.

const sql = Prisma.sql;
const MIN_REASON = 5;

let ready = false;
/** entry_restores exists (migration 20261218090000_exceptions_to_clear). */
export async function restoreReady(): Promise<boolean> {
  if (ready) return true;
  const r = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('entry_restores') IS NOT NULL AND to_regclass('entry_deletes') IS NOT NULL AS ok`.catch(() => [{ ok: false }]);
  ready = !!r[0]?.ok;
  return ready;
}
export const RESTORE_NOT_SET_UP = 'Restore is not set up on the server yet (migration 20261218090000_exceptions_to_clear – set up by the app on its next start).';

export interface DeletedStoreEntry {
  deleteId: number;
  stockId: number;
  section: string;
  lengthMm: number;
  qty: number;
  location: string | null;
  details: string | null;
  reason: string;
  deletedBy: string | null;
  deletedAt: string;
  /** Why restore is refused now (null = can be restored). */
  blocked: string | null;
  /** Pending restore request, if any. */
  requestId: number | null;
}

interface DelRow {
  id: number;
  ref_id: number;
  details: string | null;
  reason: string;
  approved_by_name: string | null;
  deleted_at: Date;
  snapshot: Record<string, unknown>;
}

const snapOf = (s: Record<string, unknown>) => ({ qty: Number(s.qty) || 0, sectionKey: String(s.sectionKey ?? ''), lengthMm: Number(s.lengthMm) || 0 });

async function blockOf(d: DelRow): Promise<string | null> {
  const row = await prisma.rmStoreStock.findUnique({ where: { id: d.ref_id } });
  if (!row) return 'The stock row is no longer there.';
  const snap = snapOf(d.snapshot);
  const reentered = await prisma.rmStoreStock.findMany({ where: { id: { not: row.id }, active: true, sectionKey: { equals: snap.sectionKey, mode: 'insensitive' }, lengthMm: snap.lengthMm, createdAt: { gt: d.deleted_at } }, select: { id: true, qty: true } });
  return restoreProblem(snap, { qty: row.qty, sectionKey: row.sectionKey, lengthMm: row.lengthMm, active: row.active }, reentered);
}

/** Deleted store-stock entries (newest first) with the restore check. */
export async function deletedStoreEntries(limit = 200): Promise<DeletedStoreEntry[]> {
  if (!(await restoreReady())) return [];
  const rows = await prisma.$queryRaw<DelRow[]>(sql`SELECT id, ref_id, details, reason, approved_by_name, deleted_at, snapshot FROM entry_deletes WHERE ref_table = 'rm_store_stock' ORDER BY deleted_at DESC LIMIT ${limit}`);
  const pending = await prisma.approvalRequest.findMany({ where: { type: 'ENTRY_RESTORE', status: { in: ['PENDING', 'APPLYING'] } }, select: { id: true, payload: true } });
  const req = new Map(pending.map((p) => [Number((p.payload as Record<string, unknown>)?.deleteId), p.id]));
  const out: DeletedStoreEntry[] = [];
  for (const d of rows) {
    const s = d.snapshot ?? {};
    out.push({
      deleteId: d.id,
      stockId: d.ref_id,
      section: String(s.section ?? s.sectionKey ?? ''),
      lengthMm: Number(s.lengthMm) || 0,
      qty: Number(s.qty) || 0,
      location: s.location ? String(s.location) : null,
      details: d.details,
      reason: d.reason,
      deletedBy: d.approved_by_name,
      deletedAt: d.deleted_at.toISOString(),
      blocked: await blockOf(d),
      requestId: req.get(d.id) ?? null,
    });
  }
  return out;
}

async function loadDelete(deleteId: number): Promise<DelRow & { ref_table: string; kind: string; request_id: number | null }> {
  if (!(await restoreReady())) throw new UserError(RESTORE_NOT_SET_UP);
  const [d] = await prisma.$queryRaw<(DelRow & { ref_table: string; kind: string; request_id: number | null })[]>(sql`SELECT id, ref_table, ref_id, kind, request_id, details, reason, approved_by_name, deleted_at, snapshot FROM entry_deletes WHERE id = ${deleteId}`);
  if (!d) throw new UserError('Deleted entry not found (already restored?).');
  if (d.ref_table !== 'rm_store_stock') throw new UserError('Only stock entries are restored here.');
  return d;
}

/** Factory: ask Admin to restore a deleted stock entry (shows in Exceptions to clear). */
export async function requestRestore(deleteId: number, reasonIn: unknown, user: AuthUser) {
  const reason = String(reasonIn ?? '').trim().slice(0, 1000);
  if (reason.length < MIN_REASON) throw new UserError(`Give the reason (${MIN_REASON}+ characters).`);
  const d = await loadDelete(deleteId);
  const block = await blockOf(d);
  if (block) throw new UserError(block);
  const s = d.snapshot ?? {};
  return createApprovalRequest({ type: 'ENTRY_RESTORE', reason, payload: { deleteId, refId: d.ref_id, reason, details: d.details ?? `${String(s.sectionKey ?? '')} ${String(s.lengthMm ?? '')} mm × ${String(s.qty ?? '')}` } }, user);
}

/** Admin: restore (direct, or applying an approved request). Checks again, then moves the delete record. */
export async function restoreStoreEntry(deleteId: number, reasonIn: unknown, admin: AuthUser, requestId: number | null = null): Promise<string> {
  if (!isAdminRole(admin.role)) throw new UserError('Only an Admin restores a deleted entry.');
  const reason = String(reasonIn ?? '').trim().slice(0, 1000);
  if (reason.length < MIN_REASON) throw new UserError(`Give the reason (${MIN_REASON}+ characters).`);
  const d = await loadDelete(deleteId);
  const block = await blockOf(d);
  if (block) throw new UserError(block);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(sql`INSERT INTO entry_restores (delete_id, ref_table, ref_id, kind, delete_request_id, delete_reason, deleted_by_name, deleted_at, snapshot, request_id, restore_reason, restored_by_id, restored_by_name)
      VALUES (${d.id}, ${d.ref_table}, ${d.ref_id}, ${d.kind}, ${d.request_id}, ${d.reason}, ${d.approved_by_name}, ${d.deleted_at}, ${JSON.stringify(d.snapshot ?? {})}::jsonb, ${requestId}, ${reason}, ${admin.id}, ${admin.name})`);
    // Never deleted: the delete record stays, its ref_table is marked "restored:…" so the entry reads as not deleted
    // and the unique (ref_table, ref_id) key is free for a later delete of the same entry.
    await tx.$executeRaw(sql`UPDATE entry_deletes SET ref_table = ${`restored:${d.id}:${d.ref_table}`} WHERE id = ${d.id}`);
    await tx.rmStoreStock.update({ where: { id: d.ref_id }, data: { active: true, updatedByName: admin.name } });
    await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: d.ref_id, fieldName: 'restored', oldValue: `deleted ${d.deleted_at.toISOString().slice(0, 10)} (${d.reason})`, newValue: `restored: ${reason}${requestId ? ` (request #${requestId})` : ''}`, ...auditUser(admin) } });
  });
  return `Stock #${d.ref_id} restored to stock.`;
}
