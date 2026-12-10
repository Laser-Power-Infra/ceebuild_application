import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { acceptancesFrom, type BomAcceptances } from '@/lib/bom/flagAccept';

// BOM flags accepted with a reason (Puja 10-12-2026), table bom_flag_acceptances (migration below). Low-level reads
// shared by the BOM checks (recheckUpload / importBom) and the "To validate this BOM" checklist. Before the migration
// is applied the BOM works as before (nothing accepted) and accepting is refused with the migration name.

const sql = Prisma.sql;
type Db = Prisma.TransactionClient | typeof prisma;

export const ACCEPT_MIGRATION = '20261216110000_bom_flag_acceptances';

export interface AcceptanceRow {
  id: number;
  orderId: number;
  uploadId: number | null;
  kind: string;
  itemKey: string;
  detail: string | null;
  reason: string;
  acceptedByName: string | null;
  acceptedAt: Date;
}

/** True once the migration is applied. to_regclass never fails, so a transaction is never aborted by the check. */
export async function acceptTableReady(db: Db): Promise<boolean> {
  const [r] = await db.$queryRaw<{ ok: boolean }[]>(sql`SELECT to_regclass('bom_flag_acceptances') IS NOT NULL AS ok`);
  return !!r?.ok;
}

/** Active (not withdrawn) acceptances of an order, oldest first. */
export async function activeAcceptances(db: Db, orderId: number): Promise<AcceptanceRow[]> {
  if (!(await acceptTableReady(db))) return [];
  return db.$queryRaw<AcceptanceRow[]>(sql`SELECT id, order_id AS "orderId", upload_id AS "uploadId", kind, item_key AS "itemKey", detail, reason,
      accepted_by_name AS "acceptedByName", accepted_at AS "acceptedAt"
    FROM bom_flag_acceptances WHERE order_id = ${orderId} AND revoked_at IS NULL ORDER BY id`);
}

/** The acceptance sets checkPieces looks up for an order. */
export async function loadAcceptances(db: Db, orderId: number): Promise<BomAcceptances> {
  return acceptancesFrom(await activeAcceptances(db, orderId));
}
