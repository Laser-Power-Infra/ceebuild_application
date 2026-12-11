import 'server-only';
import { prisma } from '@/lib/prisma';

/** Record counts per order-page sub-section (no money): empty sub-sections are folded away (Puja 01-12-2026). */
const COUNT_SQL: Record<string, string> = {
  bom: 'SELECT count(*) FROM bom_pieces WHERE order_id = $1 AND NOT scope_removed',
  mapping: 'SELECT count(*) FROM bom_pieces WHERE order_id = $1 AND NOT scope_removed AND NOT client_supply',
  qap: 'SELECT count(*) FROM order_qaps WHERE order_id = $1',
  approvals: 'SELECT count(*) FROM approval_register WHERE order_id = $1',
  mails: 'SELECT count(*) FROM order_mail_threads WHERE order_id = $1',
  indent: 'SELECT count(*) FROM rm_indents WHERE order_id = $1',
  receipt: 'SELECT count(*) FROM rm_receipts WHERE order_id = $1',
  purchase: "SELECT count(*) FROM rm_indents WHERE order_id = $1 AND status = 'ISSUED'",
  production: 'SELECT count(*) FROM production_jobs WHERE order_id = $1',
  stage: 'SELECT count(*) FROM stage_inspections WHERE order_id = $1',
  galv: 'SELECT count(*) FROM galv_challans WHERE order_id = $1',
  inspection: 'SELECT (SELECT count(*) FROM inspections WHERE order_id = $1) + (SELECT count(*) FROM inspection_calls WHERE order_id = $1)',
  di: 'SELECT count(*) FROM dispatch_instructions WHERE order_id = $1',
  dispatch: 'SELECT count(*) FROM dispatches WHERE order_id = $1',
  billing: 'SELECT (SELECT count(*) FROM invoices WHERE order_id = $1) + (SELECT count(*) FROM collections WHERE order_id = $1)',
};

/** Counts per sub-section; a section whose query fails is left out (shown, never hidden by mistake). */
export async function orderSectionCounts(orderId: number): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  await Promise.all(
    Object.entries(COUNT_SQL).map(async ([key, q]) => {
      try {
        const rows = await prisma.$queryRawUnsafe<{ n: bigint | number }[]>(`SELECT (${q})::int AS n`, orderId);
        out[key] = Number(rows[0]?.n ?? 0);
      } catch {
        /* table missing on this DB: leave the section visible */
      }
    }),
  );
  return out;
}
