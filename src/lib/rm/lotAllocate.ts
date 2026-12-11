// Received lot -> orders (Puja 06-12-2026, Aanchal 4-5 Dec receipts: one truck carries indented material for several
// orders, but every lot sat on one order). Pure: the server (src/modules/rm/server/lotAllocations.ts) loads the inputs.
//
// Each lot's bars go, in order:
//   (a) INDENT   – the order of the lot's indent (PO) line, up to that line's open bars (and, when pieces of that order's
//                  section were already supplied – rule 235 extended, 11-12-2026 – never above its open need); a lot without an indent line
//                  goes to its receipt's order up to that order's open demand (all of it when that order's demand is
//                  not known, e.g. its BOM is still a draft – the old behaviour);
//   (b) PRIORITY – other live orders with open demand of the same section (kg), High > Normal > Low, then due date;
//   (c) FREE     – the rest (order null = Free stock).
// Simple on purpose: by kg and whole bars per section. Longer lots are allocated first, and an order whose shortest open
// piece is longer than the bar is not served by that lot.
// Bars counted on an order's ISSUED indent (basis COUNTED, Puja 11-12-2026) are pinned: withPinned takes them off the lot
// and off that order's demand before this runs; the server keeps their rows.

export type AllocBasis = 'INDENT' | 'PRIORITY' | 'FREE';

export interface AllocLot {
  lotId: number;
  sectionKey: string;
  /** Measured length (mm). */
  lengthMm: number;
  bars: number;
  /** kg of one bar (standard); 0 / unknown = no PRIORITY step for this lot. */
  kgPerBar: number;
  indentLineId: number | null;
  /** Order of the indent line's indent. */
  indentOrderId: number | null;
  receiptOrderId: number;
}

export interface AllocDemand {
  orderId: number;
  sectionKey: string;
  /** Open kg = BOM − supplied (rule 235) − reserved − already allocated from other lots. */
  openKg: number;
  /**
   * kg of the section's pieces already supplied without a cutting entry (rule 235 extended, Puja 11-12-2026 – order_mark_
   * supply SUPPLIED, dispatch packing lists, pro rata to the dispatched kg). > 0 = the INDENT step for this order is capped
   * at its open kg (a fully supplied mark gets nothing). 0 / absent = the INDENT step as before.
   */
  suppliedKg?: number;
  /** Shortest open piece (mm); null = not known. */
  minPieceMm: number | null;
  /** Priority rank: 1 High, 2 Normal, 3 Low. */
  rank: number;
  /** Delivery due yyyy-mm-dd (null last). */
  due: string | null;
}

export interface AllocShare {
  lotId: number;
  orderId: number | null;
  indentLineId: number | null;
  bars: number;
  kg: number;
  basis: AllocBasis;
}

export interface AllocOptions {
  /** Open bars per indent line (ordered − already allocated to the line's order from other lots). */
  lineOpenBars: Record<number, number>;
  /** Orders whose demand is known (Correct BOM); a lot's receipt order outside it keeps the lot (no indent line). */
  knownOrders: Set<number>;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function sortDemand(d: AllocDemand[]): AllocDemand[] {
  return [...d].sort((a, b) => a.rank - b.rank || (a.due ?? '9999-12-31').localeCompare(b.due ?? '9999-12-31') || a.orderId - b.orderId);
}

/** Allocate every lot; returns the shares (bars of each lot add up to its bars). Inputs are not changed. */
export function allocateLots(lots: AllocLot[], demand: AllocDemand[], opts: AllocOptions): AllocShare[] {
  const open = new Map<string, AllocDemand>();
  for (const d of demand) open.set(`${d.orderId}|${d.sectionKey}`, { ...d, openKg: Math.max(0, d.openKg) });
  const lineOpen = new Map(Object.entries(opts.lineOpenBars).map(([k, v]) => [Number(k), Math.max(0, Math.floor(v))]));
  const out: AllocShare[] = [];
  const ordered = [...lots].sort((a, b) => b.lengthMm - a.lengthMm || a.lotId - b.lotId);
  for (const lot of ordered) {
    let left = Math.max(0, Math.floor(lot.bars));
    const kgb = lot.kgPerBar > 0 ? lot.kgPerBar : 0;
    const shares = new Map<string, AllocShare>();
    const give = (orderId: number | null, bars: number, basis: AllocBasis) => {
      if (bars <= 0) return;
      const key = `${orderId ?? 'FREE'}|${basis}`;
      const s = shares.get(key) ?? { lotId: lot.lotId, orderId, indentLineId: basis === 'INDENT' ? lot.indentLineId : null, bars: 0, kg: 0, basis };
      s.bars += bars;
      s.kg = r3(s.bars * kgb);
      shares.set(key, s);
      left -= bars;
      if (orderId !== null) {
        const d = open.get(`${orderId}|${lot.sectionKey}`);
        if (d) d.openKg = Math.max(0, d.openKg - bars * kgb);
      }
    };
    // (a) the indent line's order, up to the line's open bars – and, when part of that order's pieces of the section were
    // already supplied (rule 235 extended), never above its open need (open kg in whole bars).
    if (lot.indentLineId !== null && lot.indentOrderId !== null) {
      const lo = lineOpen.get(lot.indentLineId) ?? 0;
      const own = open.get(`${lot.indentOrderId}|${lot.sectionKey}`);
      const cap = own && (own.suppliedKg ?? 0) > 0 ? (kgb > 0 ? Math.ceil(own.openKg / kgb - 1e-9) : own.openKg > 1e-6 ? lo : 0) : Infinity;
      const n = Math.max(0, Math.min(left, lo, cap));
      give(lot.indentOrderId, n, 'INDENT');
      lineOpen.set(lot.indentLineId, lo - n);
    } else if (lot.indentLineId === null) {
      // no indent line: the receipt's order (all of it when its demand is unknown)
      if (!opts.knownOrders.has(lot.receiptOrderId)) give(lot.receiptOrderId, left, 'INDENT');
      else if (kgb > 0) {
        const d = open.get(`${lot.receiptOrderId}|${lot.sectionKey}`);
        if (d && d.openKg > 1e-6 && (d.minPieceMm === null || d.minPieceMm <= lot.lengthMm)) give(lot.receiptOrderId, Math.min(left, Math.ceil(d.openKg / kgb - 1e-9)), 'INDENT');
      }
    }
    // (b) other orders with open demand of the section, by priority then due date
    if (left > 0 && kgb > 0) {
      const cands = sortDemand([...open.values()].filter((d) => d.sectionKey === lot.sectionKey && d.openKg > 1e-6 && (d.minPieceMm === null || d.minPieceMm <= lot.lengthMm)));
      for (const d of cands) {
        if (left <= 0) break;
        give(d.orderId, Math.min(left, Math.ceil(d.openKg / kgb - 1e-9)), 'PRIORITY');
      }
    }
    // (c) the rest is free stock
    give(null, left, 'FREE');
    out.push(...shares.values());
  }
  return out;
}

/** Lots the automatic rule may (re)allocate: a lot with an active MANUAL row is never touched (kept as re-allocated by hand). */
export function autoLots<T extends { id: number }>(lots: T[], manualLotIds: Set<number>): T[] {
  return lots.filter((l) => !manualLotIds.has(l.id));
}

/** Bars of a lot pinned to an order: counted on its ISSUED indent (Puja 11-12-2026, src/lib/rm/receivedBars.ts). */
export interface PinnedShare {
  lotId: number;
  orderId: number;
  bars: number;
}

/**
 * Pinned bars stay with their order: they come off the lot before the automatic allocation, and their kg off that
 * order's open demand of the section (they already serve it). Inputs are not changed.
 */
export function withPinned(lots: AllocLot[], demand: AllocDemand[], pinned: PinnedShare[]): { lots: AllocLot[]; demand: AllocDemand[] } {
  if (!pinned.length) return { lots, demand };
  const byLot = new Map(lots.map((l) => [l.lotId, l]));
  const barsOf = new Map<number, number>();
  const kgOf = new Map<string, number>();
  for (const p of pinned) {
    const l = byLot.get(p.lotId);
    if (!l || p.bars <= 0) continue;
    barsOf.set(p.lotId, (barsOf.get(p.lotId) ?? 0) + p.bars);
    const k = `${p.orderId}|${l.sectionKey}`;
    kgOf.set(k, (kgOf.get(k) ?? 0) + p.bars * Math.max(0, l.kgPerBar));
  }
  return {
    lots: lots.map((l) => (barsOf.has(l.lotId) ? { ...l, bars: Math.max(0, l.bars - barsOf.get(l.lotId)!) } : l)),
    demand: demand.map((d) => {
      const kg = kgOf.get(`${d.orderId}|${d.sectionKey}`);
      return kg ? { ...d, openKg: Math.max(0, d.openKg - kg) } : d;
    }),
  };
}

/** Manual re-allocation must leave each pinned order at least its pinned bars; null = OK, else the reason. */
export function checkPinnedKept(shares: { orderId: number | null; bars: number }[], pinned: (PinnedShare & { what: string })[]): string | null {
  for (const p of pinned) {
    const got = shares.filter((s) => s.orderId === p.orderId).reduce((a, s) => a + s.bars, 0);
    if (got < p.bars) return `${p.bars} bar${p.bars === 1 ? '' : 's'} of this lot are counted on ${p.what} – keep at least ${p.bars} for that order (cancel that indent first to free them).`;
  }
  return null;
}

/** Same shares (order + bars + basis per lot), ignoring row order – used to skip a write when nothing changed. */
export function sameShares(a: Pick<AllocShare, 'orderId' | 'bars' | 'basis'>[], b: Pick<AllocShare, 'orderId' | 'bars' | 'basis'>[]): boolean {
  const k = (x: Pick<AllocShare, 'orderId' | 'bars' | 'basis'>[]) => x.map((s) => `${s.orderId ?? 'F'}:${s.bars}:${s.basis}`).sort().join(',');
  return k(a) === k(b);
}

/** Manual re-allocation check: whole bars, no negative share, one row per order, total = the lot's bars. */
export function checkManualShares(lotBars: number, shares: { orderId: number | null; bars: number }[]): string | null {
  if (!shares.length) return 'Give at least one share.';
  const seen = new Set<string>();
  let total = 0;
  for (const s of shares) {
    if (!Number.isInteger(s.bars) || s.bars < 0) return 'Bars must be whole numbers, 0 or more.';
    const k = String(s.orderId ?? 'FREE');
    if (seen.has(k)) return 'One row per order (and one for Free).';
    seen.add(k);
    total += s.bars;
  }
  if (total !== lotBars) return `The shares add up to ${total} bars; the lot has ${lotBars}.`;
  return null;
}

/** Short reason for a lot left pending because the mapping could not run (shown as "Pending – …"). */
export function pendingReasonOf(error: string): string {
  const e = error.toLowerCase();
  if (e.includes('still a draft')) return 'Pending – BOM draft (validate BOM)';
  if (e.includes('no bom')) return 'Pending – no BOM (upload BOM)';
  if (e.includes('kg/m')) return 'Pending – section kg/m missing';
  if (e.includes('fix these bom rows')) return 'Pending – BOM rows to fix';
  if (e.includes('on hold')) return 'Pending – BOM lines on hold';
  return 'Pending – mapping could not run';
}
