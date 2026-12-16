import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { CLOSED_STATUSES } from '@/modules/orders/columns';
import { ORDER_STATS, STATUS_SQL } from '@/modules/orders/server/query';
import { combineSupplied, emptyFacts, needMarkKey, netOpenNeeds, orderEligibility, orderMarkKey, proRataShare, type NeedBar, type NeedBreakdown, type NeedFacts, type MadeOfMark } from '@/lib/satya/openNeed';
import { reservationOrderId } from '@/lib/stores/stockReservation';
import { indentLinePieces, type PatternIn } from '@/lib/rm/stockToIndents';
import { parseEarmarkSetting, type EarmarkOrder, type EarmarkSetting } from '@/lib/stores/earmark';
import { getPlanSettings } from '@/modules/settings/server';
import { cutPiecesByMark } from './cutSoFar';
import { madeByOrderMark, suppliedSourcesByMark } from './suppliedSoFar';
import { openDemand, type Demand } from './dailyPlan';
import type { OrderPriority } from './priority';

// Open need – ONE netting for Assign to order (/stock/assign), Auto-assign free stock, the Home "Can start now from
// stock" tile (open-stock match) and the RM indent stock first (Puja 11-12-2026). Rules: src/lib/satya/openNeed.ts.
// Reads: live orders (orders STATUS_SQL / cancel status / balance moved to), the daily plan's open BOM lines
// (openDemand, every line + pieces on open cards), cut so far (cutPiecesByMark), supplied so far (suppliedSourcesByMark),
// cutting jobs on reserved / received bars, store bars reserved to the order, pending stock allocations / stock-assign
// requests and issued indent lines not yet received. Nothing is written – allocations, cards and indents never change.

const sql = Prisma.sql;
type Db = Prisma.TransactionClient | typeof prisma;

export interface OrderOpenFact {
  id: number;
  poNumber: string;
  cancelStatus: string | null;
  status: string | null;
  replacedByPo: string | null;
  dispKg: number | null;
  bomKg: number | null;
}

/** Orders with a BOM (not cancelled): derived status, balance-moved-to PO, kg dispatched (app / Tally) and BOM kg. */
export async function orderOpenFacts(ids?: number[]): Promise<OrderOpenFact[]> {
  if (ids && !ids.length) return [];
  const rows = await prisma.$queryRaw<OrderOpenFact[]>(sql`
    SELECT o.id, o.po_number AS "poNumber", o.cancel_status AS "cancelStatus", ${STATUS_SQL} AS status,
      (SELECT r.po_number FROM orders r WHERE r.id = o.replaced_by_order_id) AS "replacedByPo",
      s.disp_wt::float AS "dispKg", s.bom_wt::float AS "bomKg"
    FROM orders o JOIN "docket-party-name" d ON d.id = o.docket_id ${ORDER_STATS}
    WHERE o.cancel_status IS NULL AND EXISTS (SELECT 1 FROM bom_uploads u WHERE u.order_id = o.id) ${ids ? sql`AND o.id IN (${Prisma.join(ids)})` : sql``}`);
  return rows.map((r) => ({ ...r, dispKg: r.dispKg === null ? null : Number(r.dispKg), bomKg: r.bomKg === null ? null : Number(r.bomKg) }));
}

/** Orders for the stock earmark (PO no., utility, project, end client, scheme, client / party). */
export async function earmarkOrders(): Promise<EarmarkOrder[]> {
  const rows = await prisma.$queryRaw<{ id: number; po: string; utility: string | null; project: string | null; end_client: string | null; scheme: string | null; client: string | null; party: string | null }[]>(sql`
    SELECT o.id, o.po_number AS po, d.utility, o.project, o.end_client, o.scheme, o.client, d.party_name AS party
    FROM orders o LEFT JOIN "docket-party-name" d ON d.id = o.docket_id WHERE o.cancel_status IS NULL`);
  return rows.map((r) => ({ id: r.id, poNumber: r.po, words: [r.utility, r.project, r.end_client, r.scheme, r.client, r.party] }));
}

/** exec_settings STOCK_EARMARK ("UPCL: NC26Y-00008, …"). */
export async function earmarkSetting(): Promise<EarmarkSetting[]> {
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const { textSetting } = await import('@/lib/orderExec/settings');
  return parseEarmarkSetting(textSetting(await execSettings(), 'STOCK_EARMARK'));
}

/** Pieces of issued indent lines not yet received, per order + mark (cancelled on the purchase desk = not coming). */
async function onIndentByMark(ids: number[], bom: Map<number, { markNo: string; lengthMm: number; qty: number }[]>, endAllowanceMm: number): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!ids.length) return out;
  const inds = await prisma.rmIndent.findMany({
    where: { orderId: { in: ids }, status: 'ISSUED' },
    select: { id: true, orderId: true, plan: true, lines: { where: { lineType: { not: 'STOCK' } }, select: { id: true, sectionKey: true, barLengthMm: true, lineType: true, forMark: true, piecesPerBar: true, bars: true } } },
  });
  const lineIds = inds.flatMap((i) => i.lines.map((l) => l.id));
  if (!lineIds.length) return out;
  const [recd, ps] = await Promise.all([
    prisma.$queryRaw<{ id: number; nos: number }[]>(sql`SELECT indent_line_id AS id, sum(nos)::int AS nos FROM rm_receipt_lots WHERE decision <> 'REJECTED' AND indent_line_id IN (${Prisma.join(lineIds)}) GROUP BY 1`),
    prisma.$queryRaw<{ ok: boolean }[]>(sql`SELECT to_regclass('public.purchase_line_state') IS NOT NULL AS ok`),
  ]);
  const cancelled = ps[0]?.ok
    ? new Set((await prisma.$queryRaw<{ id: number }[]>(sql`SELECT line_id AS id FROM purchase_line_state WHERE src = 'RM' AND upper(coalesce(purchase_status, '')) = 'CANCELLED' AND line_id IN (${Prisma.join(lineIds)})`).catch(() => [])).map((r) => r.id))
    : new Set<number>();
  const got = new Map(recd.map((r) => [r.id, Number(r.nos) || 0]));
  for (const ind of inds) {
    const plan = (ind.plan ?? null) as { patterns?: PatternIn[] } | null;
    const pieces = indentLinePieces(
      ind.lines.map((l) => ({ id: l.id, sectionKey: l.sectionKey, barLengthMm: l.barLengthMm, lineType: l.lineType, forMark: l.forMark, piecesPerBar: l.piecesPerBar, bars: l.bars })),
      Array.isArray(plan?.patterns) ? plan!.patterns : [],
      bom.get(ind.orderId) ?? [],
      endAllowanceMm,
    );
    for (const l of ind.lines) {
      if (cancelled.has(l.id)) continue;
      const frac = l.bars > 0 ? Math.min(1, (got.get(l.id) ?? 0) / l.bars) : 1;
      for (const p of pieces.get(l.id) ?? []) {
        if (p.source === 'BAR') continue; // pieces not known – never netted
        const n = p.pcs - Math.round(p.pcs * frac);
        if (n > 0) out.set(orderMarkKey(ind.orderId, p.markNo), (out.get(orderMarkKey(ind.orderId, p.markNo)) ?? 0) + n);
      }
    }
  }
  // Clubbed indents (rule 260): pieces of this order cut from a bar bought on another order's indent are on indent too.
  const shared = inds.flatMap((i) => ((i.plan as { clubbed?: { sectionKey: string; fromOthers: { homeIndent: string; markNo: string; pcs: number }[] }[] } | null)?.clubbed ?? []).flatMap((c) => c.fromOthers.map((f) => ({ ...f, orderId: i.orderId, sectionKey: c.sectionKey }))));
  if (shared.length) {
    const homes = await prisma.$queryRaw<{ indent_no: string; section_key: string; bars: number; nos: number }[]>(sql`SELECT i.indent_no, l.section_key, sum(l.bars)::int AS bars,
      sum(coalesce((SELECT sum(x.nos) FROM rm_receipt_lots x WHERE x.indent_line_id = l.id AND x.decision <> 'REJECTED'), 0))::int AS nos
      FROM rm_indent_lines l JOIN rm_indents i ON i.id = l.indent_id WHERE i.status = 'ISSUED' AND i.indent_no IN (${Prisma.join([...new Set(shared.map((x) => x.homeIndent))])}) GROUP BY 1, 2`);
    for (const x of shared) {
      const h = homes.find((y) => y.indent_no === x.homeIndent && y.section_key === x.sectionKey);
      const n = h && h.bars > 0 ? x.pcs - Math.round(x.pcs * Math.min(1, h.nos / h.bars)) : 0;
      if (n > 0) out.set(orderMarkKey(x.orderId, x.markNo), (out.get(orderMarkKey(x.orderId, x.markNo)) ?? 0) + n);
    }
  }
  return out;
}

export type OpenNeedLine = Demand & { need: NeedBreakdown; assumedSupply: boolean };

export interface OpenNeedOpts {
  /** One section (assign a stock row) or all (open-stock match). */
  sectionKey?: string | null;
  orderIds?: number[];
  prio?: Map<number, OrderPriority>;
  /** "Replace indent": pieces on issued indent lines not yet received stay open (stock may replace them). */
  replaceIndent?: boolean;
  /** Pending requests not netted (the stock-assign request the auto rule is deciding). */
  excludeRequestIds?: number[];
  /** Store rows not counted as an order's own bars (the row being assigned / reassigned). */
  excludeStockIds?: number[];
  /** Order facts read once for several calls (auto-assign run). */
  facts?: OrderOpenFact[];
}

export interface OpenNeedResult {
  /** Every BOM line of the live orders with its breakdown; need.open > 0 = can still take stock. */
  lines: OpenNeedLine[];
  /** Orders with a BOM that are not live (dispatched, closed, balance moved …) with the reason. */
  notLive: { orderId: number; poNumber: string; why: string }[];
}

/** The open need of the live orders' BOM lines – see src/lib/satya/openNeed.ts. */
export async function openNeeds(opts: OpenNeedOpts = {}): Promise<OpenNeedResult> {
  const facts = opts.facts ?? (await orderOpenFacts());
  const notLive: OpenNeedResult['notLive'] = [];
  const live: number[] = [];
  const factOf = new Map(facts.map((f) => [f.id, f]));
  for (const f of facts) {
    if (opts.orderIds && !opts.orderIds.includes(f.id)) continue;
    const e = orderEligibility(f, CLOSED_STATUSES);
    if (e.ok) live.push(f.id);
    else notLive.push({ orderId: f.id, poNumber: f.poNumber, why: e.why ?? 'not live' });
  }
  if (!live.length) return { lines: [], notLive };
  const [{ lines: demand }, ps] = await Promise.all([openDemand(prisma, opts.sectionKey ?? null, null, null, opts.prio, { ungated: true, orderIds: live, detail: true }), getPlanSettings()]);
  if (!demand.length) return { lines: [], notLive };
  const ids = [...new Set(demand.map((l) => l.orderId))];
  const exReq = opts.excludeRequestIds?.length ? opts.excludeRequestIds : [0];
  const exStock = opts.excludeStockIds?.length ? opts.excludeStockIds : [0];
  const bom = new Map<number, { markNo: string; lengthMm: number; qty: number }[]>();
  for (const l of demand) (bom.get(l.orderId) ?? bom.set(l.orderId, []).get(l.orderId)!).push({ markNo: l.markNo, lengthMm: l.bomLengthMm, qty: l.bomQty ?? 0 });
  const [cut, supplied, jobs, stockJobs, reserved, pendAlloc, pendAssign, onIndent] = await Promise.all([
    cutPiecesByMark(prisma, ids),
    suppliedSourcesByMark(prisma, ids),
    prisma.$queryRaw<{ orderId: number; mark: string; pcs: number }[]>(sql`
      SELECT j.order_id AS "orderId", upper(btrim(l.mark_no)) AS mark, coalesce(sum(l.pieces_planned), 0)::int AS pcs
      FROM production_job_lines l JOIN production_jobs j ON j.id = l.job_id
      WHERE j.source_type IN ('STOCK', 'RECEIPT') AND j.order_id IN (${Prisma.join(ids)}) GROUP BY 1, 2`),
    prisma.productionJob.findMany({ where: { sourceType: 'STOCK', orderId: { in: ids }, sourceId: { not: null } }, select: { orderId: true, sourceId: true } }),
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, notToCut: null, reservedIndentNo: { startsWith: 'IND-' }, id: { notIn: exStock }, ...(opts.sectionKey ? { sectionKey: opts.sectionKey } : {}) }, select: { id: true, sectionKey: true, lengthMm: true, qty: true, reservedIndentNo: true } }),
    prisma.stockAllocation.findMany({ where: { status: 'PENDING', orderId: { in: ids } }, select: { orderId: true, bomPieceId: true, markNo: true, pcs: true, approvalRequestId: true } }),
    prisma.approvalRequest.findMany({ where: { type: 'STOCK_ASSIGN', status: { in: ['PENDING', 'APPLYING'] }, orderId: { in: ids }, refTable: 'rm_store_stock', id: { notIn: exReq } }, select: { id: true, orderId: true, refId: true, payload: true } }),
    onIndentByMark(ids, bom, ps.endAllowanceMm),
  ]);
  const f: NeedFacts = emptyFacts();
  for (const c of cut) f.cut.set(`${c.orderId}|${needMarkKey(c.mark)}`, c.pieces);
  const sup = combineSupplied(supplied);
  f.supplied = sup.byMark;
  for (const id of ids) {
    if (sup.markWise.has(id)) continue;
    const o = factOf.get(id);
    const share = proRataShare(o?.dispKg, o?.bomKg);
    if (share !== null) f.proRata.set(id, share);
  }
  // Cutting jobs on reserved / received bars: planned less cut (the open-stock match's count, per mark).
  for (const j of jobs) {
    const k = `${j.orderId}|${needMarkKey(j.mark)}`;
    f.jobsLeft.set(k, (f.jobsLeft.get(k) ?? 0) + j.pcs);
  }
  for (const [k, v] of f.jobsLeft) f.jobsLeft.set(k, Math.max(0, v - (f.cut.get(k) ?? 0)));
  // Bars reserved to the order (IND-<order>-STOCK / -<n>), not the source of one of its cutting jobs (counted there).
  const jobRows = new Set(stockJobs.map((j) => `${j.orderId}|${j.sourceId}`));
  const idSet = new Set(ids);
  const addBars = (m: Map<string, NeedBar[]>, k: string, b: NeedBar) => (m.get(k) ?? m.set(k, []).get(k)!).push(b);
  for (const r of reserved) {
    const o = reservationOrderId(r.reservedIndentNo);
    if (!o || !idSet.has(o) || jobRows.has(`${o}|${r.id}`)) continue;
    addBars(f.ownBars, `${o}|${r.sectionKey}`, { lengthMm: r.lengthMm, qty: r.qty });
  }
  for (const a of pendAlloc) {
    if (a.approvalRequestId && exReq.includes(a.approvalRequestId)) continue;
    const k = a.bomPieceId ? `${a.orderId}|${a.bomPieceId}` : `${a.orderId}|M:${needMarkKey(a.markNo)}`;
    f.pendingPcs.set(k, (f.pendingPcs.get(k) ?? 0) + a.pcs);
  }
  const refIds = [...new Set(pendAssign.map((p) => p.refId).filter((x): x is number => !!x))];
  const rows = refIds.length ? new Map((await prisma.rmStoreStock.findMany({ where: { id: { in: refIds } }, select: { id: true, sectionKey: true, lengthMm: true, qty: true } })).map((r) => [r.id, r])) : new Map();
  for (const p of pendAssign) {
    const row = p.refId ? rows.get(p.refId) : undefined;
    if (!row || !p.orderId) continue;
    const pl = (p.payload ?? {}) as Record<string, unknown>;
    const bars = Math.floor(Number(pl.pcs) || row.qty || 0);
    if (bars > 0) addBars(f.pendingBars, `${p.orderId}|${row.sectionKey}`, { lengthMm: Number(pl.lengthMm) || row.lengthMm, qty: bars });
  }
  f.onIndent = onIndent;
  const netted = netOpenNeeds(
    demand.map((l) => ({ key: l.key, orderId: l.orderId, bomPieceId: l.bomPieceId, markNo: l.markNo, sectionKey: l.sectionKey, lengthMm: l.lengthMm, bomQty: l.bomQty ?? 0, onCards: l.onCards ?? 0 })),
    f,
    { endAllowanceMm: ps.endAllowanceMm, kerfMm: ps.kerfMm },
    { replaceIndent: !!opts.replaceIndent },
  );
  const byKey = new Map(netted.map((n) => [n.key, n]));
  return { lines: demand.map((l) => ({ ...l, need: byKey.get(l.key)!.need, assumedSupply: byKey.get(l.key)!.assumedSupply })), notLive };
}

/**
 * Pieces made per mark for the RM indent (one order): the higher of the cutting entries and the pieces supplied – the
 * open need's count (madeByMark), pro rata to the kg dispatched for an order without a mark-wise supply record.
 * Safe inside the indent transaction (optional tables looked up first).
 */
export async function madePiecesByMark(db: Db, orderId: number): Promise<Map<string, MadeOfMark>> {
  // The one "made" count of every planning consumer (madeByOrderMark, src/modules/production/server/suppliedSoFar.ts).
  const made = await madeByOrderMark(db, [orderId]);
  // Keyed by mark only (the indent's cut count key).
  return new Map([...made].map(([k, v]) => [k.slice(k.indexOf('|') + 1), v]));
}
