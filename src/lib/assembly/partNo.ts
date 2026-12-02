// Part No. (assembly prefix + approved item no., e.g. 4P-5, BO-3, JB-1) as the key next to the mark on
// shop / inspection / dispatch screens, and the supply hold (DISCLAIMER lines excluded from supply until
// the client confirms in writing). Pure helpers – the DB side is src/modules/assembly/server/partNos.ts.

export const HOLD_NOTE = 'On hold – client confirmation';

export interface PartPieceRow {
  id: number;
  orderId: number;
  markNo: string | null;
  partNo: string | null;
  supplyHold: boolean;
  supplyHoldReason: string | null;
  totalQty: number | null;
  totalWtKg: number | null;
}

export interface PartInfo {
  partNo: string | null;
  /** Every BOM line of the mark is on supply hold. */
  hold: boolean;
  /** At least one line of the mark is on supply hold. */
  anyHold: boolean;
  holdReason: string | null;
  heldQty: number;
  heldKg: number;
}

export interface PartIndex {
  byId: Map<number, PartInfo>;
  byMark: Map<string, PartInfo>;
}

export const markKey = (orderId: number, markNo: string | null | undefined) => `${orderId}|${String(markNo ?? '').trim().toUpperCase()}`;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function lineInfo(p: PartPieceRow): PartInfo {
  const held = p.supplyHold;
  return {
    partNo: p.partNo?.trim() || null,
    hold: held,
    anyHold: held,
    holdReason: held ? p.supplyHoldReason : null,
    heldQty: held ? (p.totalQty ?? 0) : 0,
    heldKg: held ? (p.totalWtKg ?? 0) : 0,
  };
}

/** Index of the order's BOM lines: per line id and per order + mark (several lines of a mark merged). */
export function buildPartIndex(rows: PartPieceRow[]): PartIndex {
  const byId = new Map<number, PartInfo>();
  const byMark = new Map<string, PartInfo>();
  for (const p of rows) {
    const li = lineInfo(p);
    byId.set(p.id, li);
    if (!p.markNo?.trim()) continue;
    const k = markKey(p.orderId, p.markNo);
    const o = byMark.get(k);
    if (!o) {
      byMark.set(k, { ...li });
      continue;
    }
    const parts = new Set([...(o.partNo ? o.partNo.split(' / ') : []), ...(li.partNo ? [li.partNo] : [])]);
    byMark.set(k, {
      partNo: parts.size ? [...parts].join(' / ') : null,
      hold: o.hold && li.hold,
      anyHold: o.anyHold || li.anyHold,
      holdReason: o.holdReason ?? li.holdReason,
      heldQty: o.heldQty + li.heldQty,
      heldKg: r3(o.heldKg + li.heldKg),
    });
  }
  return { byId, byMark };
}

/** Part info of a line: by its BOM line id when known, else by order + mark. */
export function partFor(idx: PartIndex, orderId: number, markNo: string | null | undefined, bomLineId?: number | null): PartInfo | null {
  if (bomLineId && idx.byId.has(bomLineId)) return idx.byId.get(bomLineId)!;
  return idx.byMark.get(markKey(orderId, markNo)) ?? null;
}

/** "4P-5 · MARK" when a part no. is set (and differs from the mark), else the mark. */
export function markLabel(markNo: string, partNo: string | null | undefined): string {
  const p = partNo?.trim();
  if (!p || p.toUpperCase() === markNo.trim().toUpperCase()) return markNo;
  return `${p} · ${markNo}`;
}

export interface HoldSummary {
  lines: number;
  qty: number;
  kg: number;
  /** "4P-5 (MARK): reason" per held line, for the note. */
  items: string[];
  totalQty: number;
  totalKg: number;
  supplyQty: number;
  supplyKg: number;
}

/** BOM lines on supply hold vs the whole BOM (qty / kg left to supply). */
export function holdSummary(rows: Pick<PartPieceRow, 'markNo' | 'partNo' | 'supplyHold' | 'supplyHoldReason' | 'totalQty' | 'totalWtKg'>[]): HoldSummary {
  let qty = 0;
  let kg = 0;
  let totalQty = 0;
  let totalKg = 0;
  const items: string[] = [];
  for (const p of rows) {
    totalQty += p.totalQty ?? 0;
    totalKg += p.totalWtKg ?? 0;
    if (!p.supplyHold) continue;
    qty += p.totalQty ?? 0;
    kg += p.totalWtKg ?? 0;
    const name = p.partNo?.trim() ? `${p.partNo.trim()}${p.markNo?.trim() ? ` (${p.markNo.trim()})` : ''}` : p.markNo?.trim() || '(no mark)';
    items.push(p.supplyHoldReason ? `${name}: ${p.supplyHoldReason}` : name);
  }
  return { lines: items.length, qty: r3(qty), kg: r3(kg), items, totalQty: r3(totalQty), totalKg: r3(totalKg), supplyQty: r3(totalQty - qty), supplyKg: r3(totalKg - kg) };
}

/**
 * Dispatch quantity check against the supply (BOM less held lines). Returns an error when the pieces
 * dispatched (after this one) exceed the pieces to supply; null when fine or no pieces entered.
 */
export function checkDispatchPieces(a: { held: HoldSummary; dispatchedBefore: number; pieces: number | null }): string | null {
  if (!a.held.lines || a.pieces === null || a.pieces <= 0) return null;
  const after = a.dispatchedBefore + a.pieces;
  if (after <= a.held.supplyQty) return null;
  return `${HOLD_NOTE}: ${a.held.lines} BOM line(s), ${a.held.qty} pcs are excluded from supply. Pieces to supply ${a.held.supplyQty}; dispatched ${a.dispatchedBefore} + ${a.pieces} = ${after}. Record the client's written confirmation on the assembly drawings first.`;
}
