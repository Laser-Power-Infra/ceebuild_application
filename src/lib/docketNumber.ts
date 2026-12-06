import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

/** Auto-generated docket numbers look like CEE-000518. */
export const AUTO_DOCKET_NO = /^CEE-\d{6}$/;
const FIRST_NUMBER = 518;

type Db = Pick<typeof prisma, '$queryRaw'>;

/** Advisory lock key of the docket-number allocation (any constant bigint, the same everywhere). */
export const DOCKET_NO_LOCK = 5_310_543;

/**
 * Race-safe allocation (fix 31, CEE-000543): inside a transaction, the first call holds a transaction-level advisory
 * lock until commit, so two saves at the same moment read the highest number one after the other. The unique index on
 * docket_no_qtn_no stays the final check (a clash retries with the next number).
 */
export async function lockDocketNumbers(tx: Db): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(${DOCKET_NO_LOCK}::bigint)::text AS locked`);
}

/** Next free CEE- number: highest existing CEE-NNNNNN + 1 (ignores revisions like CEE-000518-R1). */
export async function nextDocketNumber(db: Db = prisma): Promise<{ nextDocketNo: string; nextNumber: number }> {
  const rows = await db.$queryRaw<{ max: number | null }[]>(Prisma.sql`
    SELECT max(substring(docket_no_qtn_no from '^CEE-([0-9]+)$')::int) AS max FROM "docket-party-name"`);
  const max = rows[0]?.max;
  const nextNumber = max != null ? Number(max) + 1 : FIRST_NUMBER;
  return { nextDocketNo: `CEE-${String(nextNumber).padStart(6, '0')}`, nextNumber };
}

/** True when a Prisma error is a unique-constraint violation (P2002). */
export function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === 'P2002';
}
