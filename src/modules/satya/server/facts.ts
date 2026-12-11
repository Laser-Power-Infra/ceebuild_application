import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { normaliseClientName, orderClientLabel } from '@/lib/orders/clientRef';
import { refId } from '@/lib/planning/partCodes';
import { activeCodesFor } from '@/modules/partcodes/server/partCodes';
import { CUT_OPS, type MarkFacts } from '@/lib/satya/stock';
import { backfillNoSql } from '@/lib/inspection/inspectionBackfill';

// Facts per open order and mark for Satya's Summary / Production tabs (spec 7A), read from the existing
// registers: BOM (latest "✓ Correct" upload), production entries, production card routes, stage
// inspections, galvanising challans, post-galvanising checks (stage cards), inspection calls,
// dispatches, accepted RM lots and store stock reserved to the order.

const sql = Prisma.sql;
const up = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();

export interface OrderFacts {
  orderId: number;
  poNumber: string;
  party: string;
  client: string | null;
  endClient: string | null;
  project: string | null;
  deliveryDue: string | null;
  bomKg: number;
  dispatchedKg: number;
  /** Accepted RM lots of the order (kg) and their weighted invoice rate (Rs/kg, null = not known). */
  lotsKg: number;
  lotsRate: number | null;
  /** Store stock reserved to the order (IND-<id>-...), kg. */
  reservedStockKg: number;
  marks: MarkFacts[];
}

/** Open orders (not cancelled / short-closed) with a "✓ Correct" BOM. `orderIds` narrows it. */
export async function loadOrderFacts(orderIds?: number[]): Promise<OrderFacts[]> {
  const orders = await prisma.order.findMany({
    where: { cancelStatus: null, ...(orderIds ? { id: { in: orderIds } } : {}) },
    select: { id: true, poNumber: true, client: true, state: true, endClient: true, scheme: true, poDate: true, project: true, deliveryDue: true, docket: { select: { partyName: true } } },
  });
  if (!orders.length) return [];
  const ids = orders.map((o) => o.id);
  const uploads = await prisma.$queryRaw<{ orderId: number; id: number; status: string }[]>(sql`SELECT DISTINCT ON (order_id) order_id AS "orderId", id, status FROM bom_uploads WHERE order_id IN (${Prisma.join(ids)}) ORDER BY order_id, id DESC`);
  const upBy = new Map(uploads.filter((u) => u.status === 'CORRECT').map((u) => [u.orderId, u.id]));
  const live = orders.filter((o) => upBy.has(o.id));
  if (!live.length) return [];
  const liveIds = live.map((o) => o.id);
  const uploadIds = live.map((o) => upBy.get(o.id)!);

  const [bom, made, routes, stage, galv, post, offered, disp, lots, reserved, codes] = await Promise.all([
    prisma.$queryRaw<{ orderId: number; mark: string; qty: number; wt: number | null; sectionKey: string | null; section: string | null; len: number | null; kgpm: number | null }[]>(sql`
      SELECT b.order_id AS "orderId", upper(btrim(p.mark_no)) AS mark, coalesce(sum(p.total_qty), 0)::float AS qty,
        (sum(p.total_wt_kg) / nullif(sum(p.total_qty), 0))::float AS wt, min(p.section_key) AS "sectionKey", min(p.section) AS section,
        max(p.length_mm)::int AS len, max(coalesce(s.kg_per_m, p.kg_per_m))::float AS kgpm
      FROM bom_pieces p JOIN bom_uploads b ON b.id = p.upload_id LEFT JOIN section_master s ON s.section_key = p.section_key
      WHERE p.upload_id IN (${Prisma.join(uploadIds)}) AND coalesce(btrim(p.mark_no), '') <> '' AND NOT coalesce(p.supply_hold, false) AND (p.raw ->> 'Sale item') IS NULL AND NOT p.scope_removed AND NOT p.client_supply
      GROUP BY 1, 2`),
    prisma.$queryRaw<{ orderId: number; mark: string; op: string; pcs: number }[]>(sql`
      SELECT order_id AS "orderId", upper(btrim(mark_no)) AS mark, operation AS op, coalesce(sum(pieces), 0)::int AS pcs
      FROM production_entries WHERE order_id IN (${Prisma.join(liveIds)}) GROUP BY 1, 2, 3`),
    prisma.$queryRaw<{ orderId: number; mark: string; route: unknown }[]>(sql`
      SELECT DISTINCT ON (order_id, upper(btrim(mark_no))) order_id AS "orderId", upper(btrim(mark_no)) AS mark, process_route AS route
      FROM production_card_line WHERE order_id IN (${Prisma.join(liveIds)}) ORDER BY order_id, upper(btrim(mark_no)), card_line_id DESC`),
    // For modification: rejections of the latest stage inspection of each mark.
    prisma.$queryRaw<{ orderId: number; mark: string; rejected: number }[]>(sql`
      SELECT DISTINCT ON (order_id, upper(btrim(mark_no))) order_id AS "orderId", upper(btrim(mark_no)) AS mark, pieces_rejected AS rejected
      FROM stage_inspections WHERE order_id IN (${Prisma.join(liveIds)}) AND mark_no IS NOT NULL ORDER BY order_id, upper(btrim(mark_no)), inspection_date DESC, id DESC`),
    // bf = pieces of inspection-backfill lots (rule 227, BF-IC…): the client inspected them – post-galv checks done.
    prisma.$queryRaw<{ orderId: number; mark: string; dir: string; pcs: number; bf: number }[]>(sql`
      SELECT c.order_id AS "orderId", upper(btrim(l.mark_no)) AS mark, c.direction AS dir, coalesce(sum(l.pieces), 0)::int AS pcs,
        coalesce(sum(l.pieces) FILTER (WHERE ${Prisma.raw(backfillNoSql('c.challan_no'))}), 0)::int AS bf
      FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id WHERE c.order_id IN (${Prisma.join(liveIds)}) GROUP BY 1, 2, 3`),
    prisma.$queryRaw<{ orderId: number; mark: string; pcs: number }[]>(sql`
      SELECT l.order_id AS "orderId", upper(btrim(l.mark_no)) AS mark, coalesce(sum(e.qty), 0)::int AS pcs
      FROM stage_card_entries e JOIN stage_card_lines l ON l.id = e.line_id JOIN stage_cards c ON c.id = e.card_id
      WHERE c.stage = 'POST_GALV' AND c.deleted_at IS NULL AND l.order_id IN (${Prisma.join(liveIds)}) GROUP BY 1, 2`),
    prisma.$queryRaw<{ orderId: number; mark: string; pcs: number }[]>(sql`
      SELECT c.order_id AS "orderId", upper(btrim(l.mark_no)) AS mark, coalesce(sum(l.insp_qty), 0)::int AS pcs
      FROM inspection_call_lines l JOIN inspection_calls c ON c.id = l.call_id
      WHERE c.order_id IN (${Prisma.join(liveIds)}) AND c.status NOT IN ('DRAFT', 'CANCELLED') GROUP BY 1, 2`),
    prisma.$queryRaw<{ orderId: number; kg: number }[]>(sql`SELECT order_id AS "orderId", coalesce(sum(wt_kg), 0)::float AS kg FROM dispatches WHERE order_id IN (${Prisma.join(liveIds)}) GROUP BY 1`),
    prisma.$queryRaw<{ orderId: number; kg: number; rateKg: number; rate: number | null }[]>(sql`
      SELECT r.order_id AS "orderId",
        coalesce(sum(coalesce(l.wt_kg, l.nos * l.measured_length_mm / 1000.0 * s.kg_per_m)), 0)::float AS kg,
        coalesce(sum(CASE WHEN r.invoice_rate IS NOT NULL THEN coalesce(l.wt_kg, l.nos * l.measured_length_mm / 1000.0 * s.kg_per_m) END), 0)::float AS "rateKg",
        (sum(r.invoice_rate * coalesce(l.wt_kg, l.nos * l.measured_length_mm / 1000.0 * s.kg_per_m)) / nullif(sum(CASE WHEN r.invoice_rate IS NOT NULL THEN coalesce(l.wt_kg, l.nos * l.measured_length_mm / 1000.0 * s.kg_per_m) END), 0))::float AS rate
      FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id LEFT JOIN section_master s ON s.section_key = l.section_key
      WHERE r.order_id IN (${Prisma.join(liveIds)}) AND l.decision IN ('ACCEPTED', 'ACCEPTED_REPLANNED', 'DEBIT_NOTE') GROUP BY 1`),
    prisma.$queryRaw<{ orderId: number; kg: number }[]>(sql`
      SELECT split_part(st.reserved_indent_no, '-', 2)::int AS "orderId", coalesce(sum(st.qty * st.length_mm / 1000.0 * s.kg_per_m), 0)::float AS kg
      FROM rm_store_stock st LEFT JOIN section_master s ON s.section_key = st.section_key
      WHERE st.active AND st.qty > 0 AND st.reserved_indent_no ~ '^IND-[0-9]+-' GROUP BY 1`),
    activeCodesFor(liveIds),
  ]);

  const key = (o: number, m: string) => `${o}|${m}`;
  const madeBy = new Map<string, Record<string, number>>();
  for (const r of made) {
    const k = key(r.orderId, r.mark);
    const rec = madeBy.get(k) ?? {};
    rec[r.op] = (rec[r.op] ?? 0) + r.pcs;
    madeBy.set(k, rec);
  }
  const routeBy = new Map(routes.map((r) => [key(r.orderId, r.mark), (Array.isArray(r.route) ? (r.route as { op?: string }[]) : []).map((x) => String(x.op ?? '')).filter(Boolean)]));
  const rejBy = new Map(stage.map((r) => [key(r.orderId, r.mark), r.rejected]));
  const galvBy = new Map<string, { out: number; inn: number; bfIn: number }>();
  for (const g of galv) {
    const k = key(g.orderId, g.mark);
    const v = galvBy.get(k) ?? { out: 0, inn: 0, bfIn: 0 };
    if (g.dir === 'OUT') v.out += g.pcs;
    else {
      v.inn += g.pcs;
      v.bfIn += g.bf ?? 0;
    }
    galvBy.set(k, v);
  }
  const postBy = new Map(post.map((r) => [key(r.orderId, r.mark), r.pcs]));
  // Rule 227: backfilled galvanising IN pieces were inspected by the client – they count as post-galv checked.
  for (const [k, v] of galvBy) if (v.bfIn > 0) postBy.set(k, (postBy.get(k) ?? 0) + v.bfIn);
  const offBy = new Map(offered.map((r) => [key(r.orderId, r.mark), r.pcs]));
  const dispBy = new Map(disp.map((d) => [d.orderId, d.kg]));
  const lotsBy = new Map(lots.map((l) => [l.orderId, l]));
  const resBy = new Map(reserved.map((r) => [r.orderId, r.kg]));
  // Part code of a mark at any length (a mark with several lengths keeps the first code found).
  const codeByMark = new Map<string, string>();
  for (const [k, v] of codes) {
    const [o, m] = k.split('|');
    if (!codeByMark.has(`${o}|${m}`)) codeByMark.set(`${o}|${m}`, v.code);
  }
  const codeOf = (orderId: number, mark: string) => codeByMark.get(`${orderId}|${mark}`) ?? null;
  const marksBy = new Map<number, MarkFacts[]>();
  for (const b of bom) {
    const k = key(b.orderId, b.mark);
    const unit = b.wt ?? (b.kgpm && b.len ? (b.kgpm * b.len) / 1000 : null);
    const m: MarkFacts = {
      orderId: b.orderId,
      markNo: b.mark,
      partCode: codes.get(refId(b.orderId, b.mark, b.len))?.code ?? codeOf(b.orderId, b.mark),
      sectionKey: b.sectionKey,
      sectionLabel: b.section ?? b.sectionKey,
      lengthMm: b.len,
      bomQty: Math.round(b.qty),
      unitWtKg: unit !== null ? Math.round(unit * 1000) / 1000 : null,
      route: routeBy.get(k) ?? [],
      made: madeBy.get(k) ?? {},
      rejectedOpen: rejBy.get(k) ?? 0,
      galvOut: galvBy.get(k)?.out ?? 0,
      galvIn: galvBy.get(k)?.inn ?? 0,
      postChecked: postBy.get(k) ?? 0,
      offered: offBy.get(k) ?? 0,
    };
    marksBy.set(b.orderId, [...(marksBy.get(b.orderId) ?? []), m]);
  }
  return live.map((o) => {
    const marks = marksBy.get(o.id) ?? [];
    const l = lotsBy.get(o.id);
    return {
      orderId: o.id,
      poNumber: o.poNumber,
      party: normaliseClientName(o.client || o.docket?.partyName) ?? '–',
      // Display label (Laser: State – project ref · PO dt); `party` stays the plain name (grouping key).
      client: orderClientLabel(o),
      endClient: o.endClient,
      project: o.project,
      deliveryDue: o.deliveryDue ? o.deliveryDue.toISOString().slice(0, 10) : null,
      bomKg: marks.reduce((a, m) => a + m.bomQty * (m.unitWtKg ?? 0), 0),
      dispatchedKg: dispBy.get(o.id) ?? 0,
      lotsKg: l?.kg ?? 0,
      lotsRate: l?.rate ?? null,
      reservedStockKg: resBy.get(o.id) ?? 0,
      marks,
    };
  });
}

/** Cut kg of an order (cutting entries x unit weight). */
export const cutKgOf = (o: OrderFacts) => o.marks.reduce((a, m) => a + CUT_OPS.reduce((s, op) => s + (m.made[op] ?? 0), 0) * (m.unitWtKg ?? 0), 0);
export { up as upperMark };
