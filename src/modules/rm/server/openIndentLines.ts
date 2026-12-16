import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { PickLine } from '@/lib/rm/receiptOrderPick';

/**
 * Lines of ISSUED indents of live orders for these sections with bars still to receive – also the ones marked "To buy"
 * (PO not entered in the app yet): that material comes in too. Lines met from stock are left out. `skipLots` = received
 * rows not counted (a receipt being moved).
 */
export async function openIndentLines(sectionKeys: string[], skipLots: number[] = []): Promise<PickLine[]> {
  if (!sectionKeys.length) return [];
  const rows = await prisma.$queryRaw<{ lineId: number; indentId: number; orderId: number; sectionKey: string; lengthMm: number; balance: number }[]>(Prisma.sql`
    SELECT l.id AS "lineId", i.id AS "indentId", i.order_id AS "orderId", l.section_key AS "sectionKey", l.bar_length_mm AS "lengthMm",
      (coalesce(l.ordered_bars, l.bars + l.buffer_bars) - coalesce((SELECT sum(x.nos) FROM rm_receipt_lots x WHERE x.indent_line_id = l.id AND x.decision NOT IN ('REJECTED', 'DELETED')
        AND x.id NOT IN (${Prisma.join(skipLots.length ? skipLots : [0])})), 0))::int AS balance
    FROM rm_indent_lines l JOIN rm_indents i ON i.id = l.indent_id JOIN orders o ON o.id = i.order_id
    WHERE i.status = 'ISSUED' AND o.cancel_status IS NULL AND l.ordered_to_kind <> 'STOCK' AND l.section_key IN (${Prisma.join(sectionKeys)})`);
  return rows.filter((r) => r.balance > 0);
}
