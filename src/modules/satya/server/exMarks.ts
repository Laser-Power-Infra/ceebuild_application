import 'server-only';
import { prisma } from '@/lib/prisma';
import { exMarkText } from '@/lib/factory/absPartsReuse';
import { GALV_TAG, markKey } from '@/lib/factory/readyParts';

// Old mark → new mark of galvanised parts reused from store (Puja 09-12-2026, ABS_PARTS_REUSE_0912): an APPROVED
// cut-piece allocation from a [GALVANISED] store row carries the old mark on the store row and the new mark on the
// allocation. Packing lists and inspection calls show "new mark (ex old mark)"; the pieces count as galvanised
// (they never go through galvanising OUT / IN). Never throws – no data = empty map.

export interface ReuseMarkInfo {
  /** "ex 108-B2 ×10" */
  ex: string;
  /** Reused galvanised pieces of the mark (approved). */
  pcs: number;
}

/** Per order: mark (upper case, trimmed) -> ex text + galvanised pieces reused. */
export async function reuseExMarks(orderIds: number[]): Promise<Map<number, Map<string, ReuseMarkInfo>>> {
  const out = new Map<number, Map<string, ReuseMarkInfo>>();
  const ids = [...new Set(orderIds.filter((x) => Number.isInteger(x) && x > 0))];
  if (!ids.length) return out;
  try {
    const rows = await prisma.$queryRawUnsafe<{ order_id: number; mark: string; pcs: number; old_mark: string | null }[]>(
      `SELECT a.order_id, a.mark_no AS mark, a.pcs, c.mark_no AS old_mark
         FROM stock_allocations a JOIN cut_piece_stock c ON c.id = a.source_id
        WHERE a.source_kind = 'CUT_PIECE' AND a.status = 'APPROVED' AND strpos(upper(coalesce(c.note, '')), $1) > 0 AND a.order_id = ANY($2::int[])
        ORDER BY a.id`,
      GALV_TAG,
      ids,
    );
    const lists = new Map<string, { orderId: number; mark: string; list: { oldMark: string; pcs: number }[]; pcs: number }>();
    for (const r of rows) {
      const mark = String(r.mark ?? '').trim().toUpperCase();
      const k = `${r.order_id}|${mark}`;
      const cur = lists.get(k) ?? { orderId: Number(r.order_id), mark, list: [], pcs: 0 };
      cur.pcs += Number(r.pcs) || 0;
      if (r.old_mark && markKey(r.old_mark) !== markKey(mark)) cur.list.push({ oldMark: r.old_mark, pcs: Number(r.pcs) || 0 });
      lists.set(k, cur);
    }
    for (const v of lists.values()) {
      const m = out.get(v.orderId) ?? out.set(v.orderId, new Map()).get(v.orderId)!;
      m.set(v.mark, { ex: exMarkText(v.list), pcs: v.pcs });
    }
  } catch (e) {
    console.error('[reuseExMarks]', e);
  }
  return out;
}
