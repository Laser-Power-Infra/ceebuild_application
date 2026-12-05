import 'server-only';
// Tally link table (user 05-12-2026): saves the matches the reconciliation finds (app record ↔ Tally voucher) so
// each order cost line shows its voucher, and an Admin can confirm or reject a match. Tally stays read-only; the
// app cost is never taken from Tally. Guarded raw SQL until migration 20261205210000_tally_links is applied.
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import type { ReconLink } from '@/lib/finance/reconcile';

const sql = Prisma.sql;
const NOT_SET_UP = 'Tally link table is not set up on the server yet (migration 20261205210000_tally_links).';

export interface TallyLinkRow {
  id: number;
  appTable: string;
  appId: string;
  tallyTable: string;
  tallyId: string;
  voucherNo: string | null;
  voucherDate: string | null;
  basis: string | null;
  status: 'AUTO' | 'CONFIRMED' | 'REJECTED';
  decidedBy: string | null;
  remark: string | null;
}

/** Save the reconciliation's matched pairs. New = AUTO; seen again = last_seen_at; a REJECTED pair is never re-linked. */
export async function saveTallyLinks(links: ReconLink[]): Promise<{ saved: number; seen: number } | { error: string }> {
  let saved = 0;
  let seen = 0;
  try {
    for (const l of links) {
      const r = await prisma.$queryRaw<{ inserted: boolean }[]>(sql`
        INSERT INTO tally_links (app_table, app_id, tally_table, tally_id, voucher_no, voucher_date, basis)
        VALUES (${l.appTable}, ${l.appId}, ${l.tallyTable}, ${l.tallyId}, ${l.voucherNo}, ${l.voucherDate}::date, ${l.basis})
        ON CONFLICT (app_table, app_id, tally_table, tally_id)
        DO UPDATE SET last_seen_at = now(), voucher_no = EXCLUDED.voucher_no, voucher_date = EXCLUDED.voucher_date
        WHERE tally_links.status <> 'REJECTED'
        RETURNING (xmax = 0) AS inserted`);
      if (r[0]?.inserted) saved++;
      else seen++;
    }
    return { saved, seen };
  } catch {
    return { error: NOT_SET_UP };
  }
}

/** Run the reconciliation and save every match (button on Reconciliation; after each Tally import). */
export async function refreshTallyLinks(): Promise<{ saved: number; seen: number } | { error: string }> {
  const { getReconciliation } = await import('./reconcile');
  const v = await getReconciliation();
  const links = [...(v.purchase?.links ?? []), ...(v.jobwork?.links ?? []), ...(v.sales?.links ?? [])];
  if (!links.length) return { saved: 0, seen: 0 };
  return saveTallyLinks(links);
}

export async function listTallyLinks(status: string | null = null, limit = 300): Promise<TallyLinkRow[] | null> {
  try {
    const rows = await prisma.$queryRaw<{ id: number; app_table: string; app_id: string; tally_table: string; tally_id: string; voucher_no: string | null; voucher_date: Date | null; basis: string | null; status: string; decided_by: string | null; remark: string | null }[]>(
      sql`SELECT id, app_table, app_id, tally_table, tally_id, voucher_no, voucher_date, basis, status, decided_by, remark FROM tally_links
          ${status ? sql`WHERE status = ${status}` : sql``} ORDER BY voucher_date DESC NULLS LAST, id DESC LIMIT ${limit}`,
    );
    return rows.map((r) => ({ id: r.id, appTable: r.app_table, appId: r.app_id, tallyTable: r.tally_table, tallyId: r.tally_id, voucherNo: r.voucher_no, voucherDate: r.voucher_date ? r.voucher_date.toISOString().slice(0, 10) : null, basis: r.basis, status: r.status as TallyLinkRow['status'], decidedBy: r.decided_by, remark: r.remark }));
  } catch {
    return null;
  }
}

export async function tallyLinkCounts(): Promise<Record<string, number> | null> {
  try {
    const rows = await prisma.$queryRaw<{ status: string; n: number }[]>(sql`SELECT status, count(*)::int AS n FROM tally_links GROUP BY status`);
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  } catch {
    return null;
  }
}

/** Admin / accounts: confirm (kept even if the reconciliation stops finding it) or reject (never re-linked). */
export async function decideTallyLink(id: number, decision: 'CONFIRMED' | 'REJECTED', remarkRaw: unknown, user: AuthUser) {
  const remark = String(remarkRaw ?? '').trim().slice(0, 500);
  if (decision === 'REJECTED' && remark.length < 3) throw new UserError('Give the reason for rejecting the match.');
  let old: { status: string; voucher_no: string | null }[];
  try {
    old = await prisma.$queryRaw(sql`SELECT status, voucher_no FROM tally_links WHERE id = ${id}`);
  } catch {
    throw new UserError(NOT_SET_UP);
  }
  if (!old.length) throw new UserError('Match not found.');
  await prisma.$transaction([
    prisma.$executeRaw(sql`UPDATE tally_links SET status = ${decision}, decided_by = ${user.name}, decided_at = now(), remark = ${remark || null} WHERE id = ${id}`),
    prisma.editLog.create({ data: { tableName: 'tally_links', recordId: id, fieldName: 'status', oldValue: old[0].status, newValue: `${decision}${remark ? `: ${remark}` : ''} (voucher ${old[0].voucher_no ?? '–'})`, ...auditUser(user) } }),
  ]);
  return { id };
}

/** Vouchers per app record (rejected left out): key `${appTable}:${appId}` → "P/123 dt 2026-11-21 (confirmed)". */
export async function vouchersFor(keys: { appTable: string; appId: string }[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!keys.length) return out;
  try {
    const rows = await prisma.$queryRaw<{ app_table: string; app_id: string; voucher_no: string | null; voucher_date: Date | null; status: string }[]>(sql`
      SELECT app_table, app_id, voucher_no, voucher_date, status FROM tally_links
      WHERE status <> 'REJECTED' AND (app_table, app_id) IN (${Prisma.join(keys.map((k) => sql`(${k.appTable}, ${k.appId})`))})
      ORDER BY voucher_date, id`);
    const by = new Map<string, string[]>();
    for (const r of rows) {
      const k = `${r.app_table}:${r.app_id}`;
      const t = `${r.voucher_no ?? '–'}${r.voucher_date ? ` dt ${r.voucher_date.toISOString().slice(0, 10)}` : ''}${r.status === 'CONFIRMED' ? ' (confirmed)' : ' (auto)'}`;
      by.set(k, [...new Set([...(by.get(k) ?? []), t])]);
    }
    for (const [k, v] of by) out.set(k, v.join(', '));
  } catch {
    // table not there yet: cost lines simply show no voucher
  }
  return out;
}
