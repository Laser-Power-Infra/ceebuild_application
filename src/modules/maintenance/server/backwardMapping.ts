import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { isPoNumber, splitPoRefs } from '@/lib/legacy/history';

// Puja 17-12-2026: month-wise backward mapping, latest month first. (1) legacy dispatch lines without a PO take the PO of
// their planning no. (planning register; one real PO number only – mail refs, stock notes and two POs in a cell stay open);
// (2) the Tally link rules run again, now with the Material Transaction sheet behind the galvaniser bills. Every step is
// the existing screen's own action (same checks, edit_logs, undo).

const USER = { id: 0, username: 'system', name: 'Planning register 17-12-2026 (system, for Puja)', role: 'Admin' } as AuthUser;

export async function backwardMapping(): Promise<string[]> {
  const out: string[] = [];
  const { confirmPos } = await import('@/modules/legacy/server/poConfirm');
  const lines = await prisma.$queryRaw<{ id: string; m: string | null; po: string | null }[]>(Prisma.sql`
    SELECT lg_row_id::text AS id, to_char(dispatch_date, 'YYYY-MM') AS m, suggested_po AS po FROM lg_v_dispatch
    WHERE status = 'PO_TO_BE_UPDATED' AND confirmed_po IS NULL AND lg_row_active(lg_row_id) ORDER BY 2 DESC NULLS LAST`);
  const ok = lines.filter((l) => l.po && isPoNumber(l.po) && splitPoRefs(l.po).length === 1);
  const months = [...new Set(ok.map((l) => l.m ?? 'no date'))];
  let saved = 0;
  for (const m of months) {
    const r = await confirmPos(ok.filter((l) => (l.m ?? 'no date') === m).map((l) => ({ lgRowId: l.id, mode: 'SUGGESTED' })), USER).catch((e: Error) => ({ saved: 0, skipped: 0, errors: [e.message] }));
    saved += r.saved;
    out.push(`dispatch ${m}: ${r.saved} line(s)${r.errors.length ? ` (${r.errors[0]})` : ''}`);
  }
  out.push(`dispatch lines: ${saved} of ${lines.length} took their PO, ${lines.length - saved} stay open`);

  const step = async (label: string, run: () => Promise<unknown>) => out.push(`${label}: ${JSON.stringify(await run().catch((e: Error) => ({ error: e.message }))).slice(0, 300)}`);
  await step('sales', async () => (await import('@/modules/finance/server/salesOrderMap')).runSalesOrderAutoLink(USER, { ai: false }));
  await step('receipts', async () => (await import('@/modules/finance/server/receiptMap')).runReceiptAutoLink(USER));
  await step('delivery notes', async () => (await import('@/modules/dispatch/server/dnOrders')).runDnOrderAutoLink(USER));
  await step('galvaniser bills', async () => (await import('@/modules/accounts/server/jwOrders')).runJwOrderAutoLink(USER));
  await step('unbilled dispatch', async () => (await import('@/modules/dispatch/server/unbilled')).runUnbilledAutoLink(USER));
  return out;
}
