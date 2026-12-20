// "Where extra cost came" per order (Puja 20-12-2026: party-wise view with a remark showing the stage where extra cost
// was incurred). Rules only, from records already in the app – never an estimate:
//  - Cutting: the order's scrap % of input above the cutting plan's process residue (SCRAP_NORM_PCT overrides if set).
//  - Make: pieces cut above the BOM qty (over-made marks).
//  - GI: galvanising challans without a weight (zinc / bill cannot be checked).
//  - Delivery: past the delivery due date with balance to dispatch (LD risk).
import { prisma } from '@/lib/prisma';

export interface CostRemark { stage: 'Cutting' | 'Make' | 'GI' | 'Delivery'; tone: 'red' | 'amber'; text: string }

export async function orderCostRemarks(): Promise<Record<number, CostRemark[]>> {
  const out: Record<number, CostRemark[]> = {};
  const add = (id: number, r: CostRemark) => (out[id] ??= []).push(r);
  const q = <T>(s: string) => prisma.$queryRawUnsafe<T[]>(s).catch(() => [] as T[]);

  // Expected cutting scrap = the cutting plan's process residue (Puja 20-12-2026); SCRAP_NORM_PCT overrides only if set.
  const [master] = await q<{ v: number }>(`SELECT value::float AS v FROM cost_rates WHERE kind = 'SCRAP_NORM_PCT' AND upper(subject) IN ('DEFAULT', 'CUTTING') AND withdrawn_at IS NULL AND effective_from <= CURRENT_DATE ORDER BY (upper(subject) = 'CUTTING') DESC, effective_from DESC LIMIT 1`);
  const [plan] = await q<{ v: number | null }>(`SELECT (sum(scrap_mm::numeric * bars_used) / nullif(sum(bar_length_mm::numeric * bars_used), 0) * 100)::float AS v FROM production_card WHERE bars_used > 0`);
  const norm = master ?? (plan?.v != null ? { v: Math.round(plan.v * 100) / 100 } : undefined);
  try {
    const { scrapTotals } = await import('@/modules/production/server/stageScrap');
    const t = await scrapTotals();
    const ids = new Map((await q<{ id: number; po: string }>(`SELECT id, po_number AS po FROM orders WHERE cancel_status IS NULL`)).map((o) => [o.po.toUpperCase(), o.id]));
    for (const r of t.byOrder) {
      const id = ids.get(String(r.key ?? '').toUpperCase());
      if (!id || r.pct === null) continue;
      if (norm && r.pct > norm.v) add(id, { stage: 'Cutting', tone: 'amber', text: `scrap ${r.pct}% vs plan residue ${norm.v}%` });
    }
  } catch {
    /* scrap totals not readable – no cutting remark */
  }
  for (const r of await q<{ id: number; marks: number; extra: number }>(`
    WITH up AS (SELECT DISTINCT ON (order_id) order_id, id FROM bom_uploads ORDER BY order_id, id DESC),
    b AS (SELECT up.order_id, upper(btrim(p.mark_no)) AS mk, sum(p.total_qty) AS q FROM bom_pieces p JOIN up ON up.id = p.upload_id WHERE coalesce(btrim(p.mark_no), '') <> '' GROUP BY 1, 2),
    c AS (SELECT order_id, upper(btrim(mark_no)) AS mk, sum(pieces) AS n FROM production_entries WHERE operation IN ('CROPPING', 'SHEARING') GROUP BY 1, 2)
    SELECT b.order_id AS id, count(*)::int AS marks, sum(c.n - b.q)::int AS extra FROM b JOIN c ON c.order_id = b.order_id AND c.mk = b.mk WHERE c.n > b.q GROUP BY 1`))
    add(r.id, { stage: 'Make', tone: 'amber', text: `${r.extra} pcs cut above BOM on ${r.marks} mark(s)` });
  for (const r of await q<{ id: number; n: number }>(`SELECT order_id AS id, count(*)::int AS n FROM galv_challans WHERE coalesce(black_wt_kg, 0) = 0 AND coalesce(galv_wt_kg, 0) = 0 GROUP BY 1`))
    add(r.id, { stage: 'GI', tone: 'amber', text: `${r.n} galvanising challan(s) without weight – zinc / bill not checkable` });
  for (const r of await q<{ id: number; days: number }>(`
    SELECT o.id, (CURRENT_DATE - o.delivery_due)::int AS days FROM orders o
     WHERE o.cancel_status IS NULL AND o.delivery_due IS NOT NULL AND o.delivery_due < CURRENT_DATE
       AND coalesce((SELECT sum(wt_kg) FROM dispatches d WHERE d.order_id = o.id), 0) < coalesce((SELECT sum(p.total_wt_kg) FROM bom_pieces p WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = o.id)), 1) * 0.98`))
    add(r.id, { stage: 'Delivery', tone: 'red', text: `${r.days} days past due – LD risk` });
  return out;
}
