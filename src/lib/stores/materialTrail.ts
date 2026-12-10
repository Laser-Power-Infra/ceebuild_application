/**
 * Material trail (backlog 3.2, Puja 08/09-12-2026: Factory › Stock › Traceability): search by heat no. / RM lot /
 * mark / PO and follow the material – RM receipt lot → bars to orders → cutting entries / cards → later stages →
 * galvanising → inspection → dispatch. Pure rules, unit-tested in tests/materialTrail.test.ts; the reads are in
 * src/modules/stores/server/materialTrail.ts (existing tables only).
 */
import { lotIdsInText, sameSectionKey } from '@/lib/registers/galvRmTrail';
import { STAGE_ORDER, stageLabel } from '@/lib/planning/prodStages';

export interface TrailQuery {
  /** Text as typed (heat no., receipt / invoice no., PO no., mark). */
  text: string;
  /** RM lot id when the query names one ("lot #12", "lot 12", "#12"). */
  lotId: number | null;
  /** Mark no. as stored on card lines (upper case, single spaces). */
  mark: string;
}

/** Mark no. key: upper case, spaces collapsed. */
export const markKey = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

/** The search box value; null when shorter than two characters. */
export function parseTrailQuery(q: string | null | undefined): TrailQuery | null {
  const text = String(q ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (text.length < 2) return null;
  const named = lotIdsInText(text)[0] ?? Number(/^(?:lot\s*)?#\s*(\d{1,9})$/i.exec(text)?.[1] ?? /^lot\s+(\d{1,9})$/i.exec(text)?.[1] ?? NaN);
  return { text, lotId: Number.isInteger(named) && named > 0 ? named : null, mark: markKey(text) };
}

/** Why a mark is on the trail (shown on every row – an allocation is a backward mapping, not a record of the bar). */
export type TrailBasis = 'LOT_ON_ENTRY' | 'LOT_ALLOCATED' | 'LOT_RECEIVED' | 'MARK' | 'PO';
export const TRAIL_BASIS_LABEL: Record<TrailBasis, string> = {
  LOT_ON_ENTRY: 'Lot named on the cutting entry',
  LOT_ALLOCATED: 'Assumed – lot allocated to the order (same section)',
  LOT_RECEIVED: 'Assumed – lot received on the order (same section)',
  MARK: 'Mark searched',
  PO: 'PO searched',
};
/** Strongest basis first: a mark keeps the best reason it was found by. */
const BASIS_RANK: TrailBasis[] = ['LOT_ON_ENTRY', 'MARK', 'PO', 'LOT_ALLOCATED', 'LOT_RECEIVED'];

export interface ScopeLine {
  cardLineId: number;
  orderId: number;
  markNo: string;
  sectionKey: string | null;
}
export interface ScopeLot {
  id: number;
  sectionKey: string;
  /** Order the lot was received on (rm_receipts.order_id). */
  receivedOrderId: number | null;
  /** Orders the lot's bars are allocated to (active rm_lot_allocations). */
  allocatedOrderIds: number[];
}

/**
 * Order + mark pairs on the trail with the reason. Lot search: entries naming the lot first; else card lines of the
 * orders holding the lot (allocation, else the receipt's order) with the lot's section. Mark / PO search: as typed.
 */
export function trailScope(o: {
  query: TrailQuery;
  lots: ScopeLot[];
  /** Card lines of the orders in question (with the card's section). */
  lines: ScopeLine[];
  /** Cutting / stage entries that name a lot in their remark / material source. */
  namedEntries: { cardLineId: number | null; orderId: number | null; markNo: string | null; text: string | null }[];
  poOrderIds: number[];
}): Map<string, { orderId: number; mark: string; basis: TrailBasis }> {
  const out = new Map<string, { orderId: number; mark: string; basis: TrailBasis }>();
  const add = (orderId: number | null, mark: string | null, basis: TrailBasis) => {
    const m = markKey(mark);
    if (!orderId || !m) return;
    const k = `${orderId}|${m}`;
    const prev = out.get(k);
    if (!prev || BASIS_RANK.indexOf(basis) < BASIS_RANK.indexOf(prev.basis)) out.set(k, { orderId, mark: m, basis });
  };
  const lineBy = new Map(o.lines.map((l) => [l.cardLineId, l]));
  const lotIds = new Set(o.lots.map((l) => l.id));
  const namedLots = new Set<number>();
  for (const e of o.namedEntries) {
    const hit = lotIdsInText(e.text).filter((id) => lotIds.has(id));
    if (!hit.length) continue;
    hit.forEach((id) => namedLots.add(id));
    const l = e.cardLineId ? lineBy.get(e.cardLineId) : undefined;
    add(l?.orderId ?? e.orderId, l?.markNo ?? e.markNo, 'LOT_ON_ENTRY');
  }
  // Lots no entry names: backward mapping by order + section (marked "Assumed").
  for (const lot of o.lots) {
    if (namedLots.has(lot.id)) continue;
    const orders = lot.allocatedOrderIds.length ? lot.allocatedOrderIds : lot.receivedOrderId ? [lot.receivedOrderId] : [];
    const basis: TrailBasis = lot.allocatedOrderIds.length ? 'LOT_ALLOCATED' : 'LOT_RECEIVED';
    for (const l of o.lines) if (orders.includes(l.orderId) && sameSectionKey(l.sectionKey, lot.sectionKey)) add(l.orderId, l.markNo, basis);
  }
  for (const l of o.lines) {
    if (o.query.mark && markKey(l.markNo) === o.query.mark) add(l.orderId, l.markNo, 'MARK');
    if (o.poOrderIds.includes(l.orderId)) add(l.orderId, l.markNo, 'PO');
  }
  return out;
}

/** Stage columns of the trail: the operations that have entries, in shop order (cutting first). */
export function stageColumns(ops: Iterable<string>): { op: string; label: string }[] {
  const set = [...new Set(ops)];
  const rank = (op: string) => {
    const i = (STAGE_ORDER as readonly string[]).indexOf(op);
    return i < 0 ? STAGE_ORDER.length : i;
  };
  return set.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((op) => ({ op, label: stageLabel(op) }));
}
