// Open stock for immediate start (spec 7D, Puja 02-12-2026): free uncut bars, unassigned cut pieces and
// usable offcuts matched to open orders' uncovered BOM pieces – same section / grade, length >= cut +
// allowance, best fit, common part codes first, order priority. Computed live on every view, so it is
// "re-run" after every inward, new order, BOM revision and production entry. Pure, tests in
// tests/satyaApp.test.ts.

import { keepForOk } from '@/lib/factory/galvReuse1112';

export type SourceKind = 'FREE_BAR' | 'OFFCUT' | 'CUT_PIECE';

export interface StockSource {
  kind: SourceKind;
  id: number;
  sectionKey: string;
  grade: string | null;
  lengthMm: number;
  nos: number;
  /** Cut pieces: their part code (common part codes match first). */
  partCode?: string | null;
  heatNo?: string | null;
  nablOpen?: boolean;
  verificationPending?: boolean;
  label?: string;
  /** Cut pieces: mark stamped on them and how they may be used (src/lib/factory/readyParts.ts cutPieceUse). */
  markNo?: string | null;
  /** ANY (default) | SAME_MARK = finished part, only the same mark at the same length (never re-cut) | HOLD = never matched. */
  use?: 'ANY' | 'SAME_MARK' | 'HOLD';
  /**
   * Cut pieces kept for some orders only ([KEEP FOR …] in the note, e.g. GALV sheet rows "CAN BE MAPPED AGAINST" UPCL
   * NC26Y-00008 / NC26Y-00016 – Puja 11-12-2026): PO keys; never matched to any other order. Empty = any order.
   */
  keepFor?: string[];
  /** Earmarked stock (Puja 11-12-2026, src/lib/stores/earmark.ts – e.g. "UPCL – DO NOT USE FOR OTHER ORDERS"): only these orders. */
  onlyOrderIds?: number[] | null;
}

export interface UncoveredNeed {
  orderId: number;
  poNumber: string;
  bomPieceId: number;
  markNo: string;
  sectionKey: string;
  grade: string | null;
  cutLengthMm: number;
  openPcs: number;
  unitWtKg: number | null;
  partCode: string | null;
  /** 1 High, 2 Normal, 3 Low (production priority). */
  priorityRank: number;
  due: string | null;
}

export interface Allocation {
  orderId: number;
  poNumber: string;
  bomPieceId: number;
  markNo: string;
  partCode: string | null;
  cutLengthMm: number;
  sourceKind: SourceKind;
  sourceId: number;
  sourceLengthMm: number;
  sectionKey: string;
  bars: number;
  pcs: number;
  kg: number | null;
  /** Unused length per bar (mm). */
  leftoverMm: number;
  grade: string | null;
  heatNo: string | null;
  nablOpen: boolean;
  verificationPending: boolean;
}

export interface MatchSettings {
  allowanceMm: number;
  sameGrade: boolean;
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();
const gradeOk = (a: string | null, b: string | null, same: boolean) => !same || !a || !b || norm(a) === norm(b);

/** Pieces of `cut` one source length yields (each piece takes cut + allowance). */
export const piecesPerBar = (lengthMm: number, cutMm: number, allowanceMm: number) => (cutMm > 0 ? Math.floor(lengthMm / (cutMm + allowanceMm)) : 0);

/** Needs in order priority: High first, then earliest due, then longest cut (long pieces need long bars). */
export function sortNeeds(needs: UncoveredNeed[]): UncoveredNeed[] {
  return [...needs].sort((a, b) => a.priorityRank - b.priorityRank || (a.due ?? '9999').localeCompare(b.due ?? '9999') || b.cutLengthMm - a.cutLengthMm || a.orderId - b.orderId);
}

/**
 * Greedy match. For each need (priority order): cut pieces with the same part code, then cut pieces of
 * the same section / grade long enough, then bars / offcuts with the best fit (least leftover per bar,
 * then the shortest bar so long bars stay free). Sources are consumed as they are used.
 */
export function matchOpenStock(sourcesIn: StockSource[], needsIn: UncoveredNeed[], s: MatchSettings): Allocation[] {
  const sources = sourcesIn.filter((x) => x.nos > 0 && x.lengthMm > 0 && x.use !== 'HOLD').map((x) => ({ ...x }));
  // Finished parts (Puja 09-12-2026): only for the same mark at the same length – never re-cut to another piece.
  // Kept for some orders only (UPCL GALV rows, Puja 11-12-2026): every other order never gets them.
  // Earmarked stock (e.g. UPCL – do not use for other orders) goes only to its orders.
  const sameMarkOk = (x: StockSource, need: UncoveredNeed) => keepForOk(x.keepFor, need.poNumber) && (!x.onlyOrderIds || x.onlyOrderIds.includes(need.orderId)) && (x.use !== 'SAME_MARK' || (norm(x.markNo) === norm(need.markNo) && x.lengthMm === need.cutLengthMm));
  const out: Allocation[] = [];
  for (const need of sortNeeds(needsIn)) {
    let open = need.openPcs;
    if (open <= 0) continue;
    const take = (src: (typeof sources)[number], bars: number, pcs: number, perBar: number) => {
      src.nos -= bars;
      open -= pcs;
      out.push({
        orderId: need.orderId,
        poNumber: need.poNumber,
        bomPieceId: need.bomPieceId,
        markNo: need.markNo,
        partCode: need.partCode,
        cutLengthMm: need.cutLengthMm,
        sourceKind: src.kind,
        sourceId: src.id,
        sourceLengthMm: src.lengthMm,
        sectionKey: src.sectionKey,
        bars,
        pcs,
        kg: need.unitWtKg !== null ? Math.round(need.unitWtKg * pcs * 1000) / 1000 : null,
        leftoverMm: src.kind === 'CUT_PIECE' ? src.lengthMm - need.cutLengthMm : src.lengthMm - perBar * (need.cutLengthMm + s.allowanceMm),
        grade: src.grade,
        heatNo: src.heatNo ?? null,
        nablOpen: !!src.nablOpen,
        verificationPending: src.verificationPending !== false,
      });
    };
    // 1. cut pieces of the same common part code (exact part).
    if (need.partCode)
      for (const src of sources.filter((x) => x.kind === 'CUT_PIECE' && x.nos > 0 && norm(x.partCode) === norm(need.partCode) && sameMarkOk(x, need))) {
        if (open <= 0) break;
        const n = Math.min(open, src.nos);
        take(src, n, n, 1);
      }
    // 2. cut pieces of the same section / grade that are long enough (one piece each, re-cut to length).
    const pieceFits = sources
      .filter((x) => x.kind === 'CUT_PIECE' && x.nos > 0 && sameMarkOk(x, need) && x.sectionKey === need.sectionKey && gradeOk(x.grade, need.grade, s.sameGrade) && x.lengthMm >= need.cutLengthMm + (x.lengthMm === need.cutLengthMm ? 0 : s.allowanceMm))
      .sort((a, b) => a.lengthMm - b.lengthMm);
    for (const src of pieceFits) {
      if (open <= 0) break;
      const n = Math.min(open, src.nos);
      take(src, n, n, 1);
    }
    // 3. bars / offcuts: best fit.
    while (open > 0) {
      const cands = sources
        .filter((x) => x.kind !== 'CUT_PIECE' && x.nos > 0 && x.sectionKey === need.sectionKey && gradeOk(x.grade, need.grade, s.sameGrade) && (!x.onlyOrderIds || x.onlyOrderIds.includes(need.orderId)) && keepForOk(x.keepFor, need.poNumber))
        .map((x) => ({ x, per: piecesPerBar(x.lengthMm, need.cutLengthMm, s.allowanceMm) }))
        .filter((c) => c.per > 0);
      if (!cands.length) break;
      // Leftover per bar for the pieces actually needed from it.
      const fit = (c: (typeof cands)[number]) => {
        const used = Math.min(c.per, open);
        return c.x.lengthMm - used * (need.cutLengthMm + s.allowanceMm);
      };
      cands.sort((a, b) => fit(a) - fit(b) || a.x.lengthMm - b.x.lengthMm || a.x.id - b.x.id);
      const best = cands[0];
      const bars = Math.min(best.x.nos, Math.ceil(open / best.per));
      const pcs = Math.min(open, bars * best.per);
      take(best.x, bars, pcs, Math.min(best.per, pcs));
    }
  }
  return out;
}

/** "Can start now from stock – X MT across N orders". */
export function startNowSummary(allocs: Pick<Allocation, 'orderId' | 'kg'>[]): { mt: number; orders: number; kg: number } {
  const kg = allocs.reduce((a, x) => a + (x.kg ?? 0), 0);
  return { kg: Math.round(kg * 1000) / 1000, mt: Math.round(kg) / 1000, orders: new Set(allocs.map((a) => a.orderId)).size };
}

/**
 * RM indent netting: pieces already covered by approved stock allocations ("From stock") are taken off
 * the indent pieces (by mark + cut length). Returns the netted pieces and what was netted.
 */
export function netFromStock<P extends { markNo: string; lengthMm: number; qty: number }>(pieces: P[], fromStock: { markNo: string; lengthMm: number; pcs: number }[]): { pieces: P[]; netted: { markNo: string; lengthMm: number; pcs: number }[] } {
  const left = new Map<string, number>();
  for (const f of fromStock) {
    const k = `${norm(f.markNo)}|${f.lengthMm}`;
    left.set(k, (left.get(k) ?? 0) + f.pcs);
  }
  const netted: { markNo: string; lengthMm: number; pcs: number }[] = [];
  const out: P[] = [];
  for (const p of pieces) {
    const k = `${norm(p.markNo)}|${p.lengthMm}`;
    const avail = left.get(k) ?? 0;
    const n = Math.min(avail, p.qty);
    if (n > 0) {
      left.set(k, avail - n);
      netted.push({ markNo: p.markNo, lengthMm: p.lengthMm, pcs: n });
    }
    if (p.qty - n > 0) out.push({ ...p, qty: p.qty - n });
  }
  return { pieces: out, netted };
}
