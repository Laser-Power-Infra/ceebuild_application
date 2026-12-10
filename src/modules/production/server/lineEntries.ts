import { prisma } from '@/lib/prisma';

/** One saved entry shown directly under its order · mark line on Stage entry (Puja 09-12-2026). */
export type LineEntry = { id: number; date: string; shift: string | null; qty: number; machine: string; by: string | null; enteredBy: string | null; enteredById: number | null; /** IST day the entry was made (Undo: same day only). */ enteredDay: string; remark: string | null; /** Kanta slips of the entry (rule 218), "Net … kg" / "Slip pending – …". */ kanta?: string | null };

/** Key of a card line at a stage: `${cardLineId}|${operation}`. */
export const lineKey = (cardLineId: number, operation: string) => `${cardLineId}|${operation}`;

/**
 * Entries already saved on the given card lines at the given operations, newest first, grouped per line. Deleted entries
 * (qty set to 0 by the delete path) are left out.
 */
export async function entriesByLine(cardLineIds: number[], operations: string[]): Promise<Record<string, LineEntry[]>> {
  const ids = [...new Set(cardLineIds.filter((n) => Number.isFinite(n) && n > 0))];
  if (!ids.length || !operations.length) return {};
  const rows = await prisma.cardEntry.findMany({
    where: { cardLineId: { in: ids }, operation: { in: operations }, qtyMade: { gt: 0 } },
    select: { id: true, cardLineId: true, operation: true, entryDate: true, enteredAt: true, shift: true, qtyMade: true, machineCode: true, operatorName: true, enteredBy: true, enteredById: true, remark: true },
    orderBy: [{ entryDate: 'desc' }, { id: 'desc' }],
  });
  const out: Record<string, LineEntry[]> = {};
  // Rule 218: kanta slips attached to an entry ("+ kanta slip" on Production Entry) show with it.
  const { kantaTextsByRef } = await import('@/modules/factory/server/kantaSlips');
  const K = rows.length ? await kantaTextsByRef('PRODUCTION_ENTRY', rows.map((r) => r.id)) : new Map<number, string>();
  for (const r of rows) {
    const k = lineKey(r.cardLineId!, r.operation);
    (out[k] ??= []).push({
      id: r.id,
      date: (r.entryDate ?? r.enteredAt).toISOString().slice(0, 10).split('-').reverse().join('-'),
      shift: r.shift,
      qty: r.qtyMade,
      machine: r.machineCode,
      by: r.operatorName,
      enteredBy: r.enteredBy,
      enteredById: r.enteredById,
      enteredDay: new Date(r.enteredAt.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10),
      remark: r.remark,
      kanta: K.get(r.id) ?? null,
    });
  }
  return out;
}
