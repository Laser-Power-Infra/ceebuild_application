// Received bars given to an order, netted off its RM indent (Puja 11-12-2026: "Yes, fix the received bars gap").
// Pure part – tests/receivedBarsIndent.test.ts; the data side is src/modules/rm/server/receivedBars.ts.
//
// A received lot's bars are split over orders by the lot allocation (src/lib/rm/lotAllocate.ts, rm_lot_allocations):
// INDENT = the lot's own indent line's order (that IS its indent), PRIORITY = given to another order with open demand,
// MANUAL = re-allocated by hand, FREE = free stock. Until now only approved stock allocations and store stock were netted
// off an order's indent, so bars received on ANOTHER order's indent and given to this order were bought again.
//
//  - Counted for the order: its PRIORITY / MANUAL / COUNTED shares of usable lots (accepted, accepted – re-planned, debit
//    note; never waiting / on hold / rejected / delete pending), never a lot of its own indent, less the bars another
//    order's production jobs took beyond that order's own share (eats the lot's free bars first).
//  - The bars are nested with the order's pieces BEFORE the indent planner, with the receipt-mapping nesting (mapLots,
//    measured length, kerf, end trim – the same nesting the production reservation uses): used first, whatever the
//    yield, and also for marks the Mixed plan would otherwise put on custom-length bars. The pieces they give come off
//    the indent; the rest is planned as before.
//  - No moving afterwards: when the indent is ISSUED the bars it counted are pinned to the order (basis COUNTED, reason
//    "Counted on indent IND-…"); the automatic re-allocation keeps COUNTED rows while that indent is issued, a re-allocation
//    by hand must leave the order at least those bars. A cancelled indent frees them (next automatic run).
import { mapLots, type DemandPiece, type MapLotInput } from '@/lib/planning/lotMapping';
import { lotClass } from '@/lib/planning/receiptPlan';
import type { PlanPiece } from '@/lib/planning/cutting';

/** Basis of a lot share pinned to the order whose issued indent counted it. */
export const COUNTED_BASIS = 'COUNTED';
/** Shares netted off the order's indent (never INDENT – the order's own indent material – or FREE). */
export const NETTED_BASES: readonly string[] = ['PRIORITY', 'MANUAL', COUNTED_BASIS];

export interface ReceivedShare {
  orderId: number | null;
  bars: number;
  basis: string;
}

export interface ReceivedLotIn {
  lotId: number;
  sectionKey: string;
  sectionLabel?: string | null;
  orderedLengthMm: number;
  /** Measured length (mm); 0 / null = not measured, the ordered length is used. */
  measuredLengthMm: number | null;
  nos: number;
  decision: string;
  lengthStatus: string;
  /** Delete waiting for approval – on hold, never counted. */
  onHold?: boolean;
  /** Order of the indent line the lot was received against (null = none). */
  indentOrderId: number | null;
  /** Active allocation rows of the lot. */
  shares: ReceivedShare[];
  /** Bars of the lot taken by production jobs (reserved incl. pulled), per order. */
  jobBars?: Record<number, number>;
  /** Words for the note: supplier, receipt date (yyyy-mm-dd), indent no. it came on + its PO no. */
  vendor?: string | null;
  receiptDate?: string | null;
  indentNo?: string | null;
  poNumber?: string | null;
}

export interface ReceivedBars {
  lotId: number;
  sectionKey: string;
  sectionLabel: string;
  lengthMm: number;
  /** Bars of the lot given to the order and still there for it. */
  bars: number;
  /** Bars of the order's share taken by another order's cutting (not counted). */
  usedElsewhere: number;
  /** "Received lot – Aanchal 04-12-2026, indent IND-31-1 (PO 112), Flat 50x6 6000 mm" */
  source: string;
}

const ddmmyyyy = (d: string | null | undefined) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : null);

/** Business words for a received lot: supplier, receipt date, the indent it came on (with its PO no.), section, length. */
export function receivedLotWords(l: { vendor?: string | null; receiptDate?: string | null; indentNo?: string | null; poNumber?: string | null; sectionLabel: string; lengthMm: number }): string {
  const came = l.indentNo ? `indent ${l.indentNo}${l.poNumber ? ` (PO ${l.poNumber})` : ''}` : l.poNumber ? `PO ${l.poNumber}` : null;
  const head = [l.vendor?.trim() || null, ddmmyyyy(l.receiptDate)].filter(Boolean).join(' ');
  return `Received lot – ${[head || null, came, `${l.sectionLabel} ${l.lengthMm} mm`].filter(Boolean).join(', ')}`;
}

/** Usable for cutting: accepted / re-planned / debit note (OK length first, decided after). Waiting / rejected never. */
export const usableLot = (decision: string, lengthStatus: string) => {
  const c = lotClass(decision, lengthStatus);
  return c === 'OK' || c === 'DECIDED';
};

/**
 * Bars of each received lot counted for `orderId`: its PRIORITY / MANUAL / COUNTED shares of usable lots, never a lot of
 * its own indent, less what other orders' jobs took beyond their own shares (those eat the free bars first).
 */
export function receivedBarsFor(orderId: number, lots: ReceivedLotIn[]): ReceivedBars[] {
  const out: ReceivedBars[] = [];
  for (const l of lots) {
    if (l.onHold || !usableLot(l.decision, l.lengthStatus)) continue;
    if (l.indentOrderId !== null && l.indentOrderId === orderId) continue;
    const share = l.shares.filter((s) => s.orderId === orderId && NETTED_BASES.includes(s.basis)).reduce((a, s) => a + Math.max(0, s.bars), 0);
    if (share <= 0) continue;
    const free = l.shares.filter((s) => s.orderId === null).reduce((a, s) => a + Math.max(0, s.bars), 0);
    const shareOf = new Map<number, number>();
    for (const s of l.shares) if (s.orderId !== null) shareOf.set(s.orderId, (shareOf.get(s.orderId) ?? 0) + Math.max(0, s.bars));
    let excess = 0;
    for (const [o, b] of Object.entries(l.jobBars ?? {})) {
      const id = Number(o);
      if (id === orderId) continue;
      excess += Math.max(0, b - (shareOf.get(id) ?? 0));
    }
    const lost = Math.min(share, Math.max(0, excess - free));
    const bars = Math.min(Math.max(0, Math.floor(l.nos)), share - lost);
    const lengthMm = l.measuredLengthMm && l.measuredLengthMm > 0 ? l.measuredLengthMm : l.orderedLengthMm;
    const sectionLabel = l.sectionLabel?.trim() || l.sectionKey;
    out.push({ lotId: l.lotId, sectionKey: l.sectionKey, sectionLabel, lengthMm, bars, usedElsewhere: share - bars, source: receivedLotWords({ ...l, sectionLabel, lengthMm }) });
  }
  return out.sort((a, b) => a.sectionKey.localeCompare(b.sectionKey) || b.lengthMm - a.lengthMm || a.lotId - b.lotId);
}

export interface ReceivedUse {
  lotId: number;
  source: string;
  sectionKey: string;
  sectionLabel: string;
  lengthMm: number;
  /** Bars given to the order. */
  bars: number;
  /** Bars the indent counts (pieces nested on them). */
  barsUsed: number;
  pieces: { markNo: string; lengthMm: number; pcs: number }[];
}

export interface NestSettings {
  kerfMm: number;
  endAllowanceMm: number;
  minOffcutMm: number;
}

/**
 * The order's pieces nested on its received bars first (receipt-mapping nesting: measured length, kerf, end trim, best
 * fill over all the order's marks of the section, whatever the yield). Returns the pieces left for the indent planner
 * (input order kept) and what each lot covers.
 */
export function nestReceivedBars(pieces: PlanPiece[], bars: ReceivedBars[], s: NestSettings): { pieces: PlanPiece[]; uses: ReceivedUse[] } {
  const lots = bars.filter((b) => b.bars > 0 && b.lengthMm > 0);
  const sections = new Set(lots.map((b) => b.sectionKey));
  const demand: Record<string, DemandPiece[]> = {};
  for (const p of pieces) if (sections.has(p.sectionKey) && p.qty > 0) (demand[p.sectionKey] ??= []).push({ orderId: 1, poNumber: '', markNo: p.markNo, lengthMm: p.lengthMm, qty: p.qty, sectionKey: p.sectionKey });
  const input: MapLotInput[] = lots.map((b) => ({
    id: b.lotId,
    sectionKey: b.sectionKey,
    sectionLabel: b.sectionLabel,
    orderedLengthMm: b.lengthMm,
    measuredLengthMm: b.lengthMm,
    nos: b.bars,
    kgPerM: null,
    plannedCuts: null,
    ratePerKg: null,
    overrideDecision: 'ACCEPTED',
  }));
  const r = lots.length ? mapLots(input, demand, { kerfMm: s.kerfMm, endAllowanceMm: s.endAllowanceMm, minOffcutMm: s.minOffcutMm, scrapLimitPct: 100, ownOrderId: 1 }) : { lots: [] };
  const taken = new Map<string, number>();
  const k = (sec: string, mark: string, len: number) => `${sec}|${mark}|${len}`;
  const byLot = new Map(r.lots.map((m) => [m.lotId, m]));
  const uses: ReceivedUse[] = bars.map((b) => {
    const m = byLot.get(b.lotId);
    const got = new Map<string, { markNo: string; lengthMm: number; pcs: number }>();
    for (const p of m?.patterns ?? [])
      for (const t of p.takes) {
        const g = got.get(`${t.markNo}|${t.lengthMm}`) ?? { markNo: t.markNo, lengthMm: t.lengthMm, pcs: 0 };
        g.pcs += t.qty;
        got.set(`${t.markNo}|${t.lengthMm}`, g);
        taken.set(k(b.sectionKey, t.markNo, t.lengthMm), (taken.get(k(b.sectionKey, t.markNo, t.lengthMm)) ?? 0) + t.qty);
      }
    return {
      lotId: b.lotId,
      source: b.source,
      sectionKey: b.sectionKey,
      sectionLabel: b.sectionLabel,
      lengthMm: b.lengthMm,
      bars: b.bars,
      barsUsed: (m?.patterns ?? []).reduce((a, p) => a + p.bars, 0),
      pieces: [...got.values()].sort((x, y) => x.markNo.localeCompare(y.markNo) || y.lengthMm - x.lengthMm),
    };
  });
  const left: PlanPiece[] = [];
  for (const p of pieces) {
    const key = k(p.sectionKey, p.markNo, p.lengthMm);
    const n = Math.min(p.qty, taken.get(key) ?? 0);
    if (n > 0) taken.set(key, (taken.get(key) ?? 0) - n);
    if (p.qty - n > 0) left.push(n ? { ...p, qty: p.qty - n } : p);
  }
  return { pieces: left, uses };
}

/** Warning on the indent (the "From stock" warning names the received lots). */
export function receivedWarning(uses: ReceivedUse[]): string | null {
  const used = uses.filter((u) => u.barsUsed > 0);
  const idle = uses.filter((u) => u.bars > 0 && u.barsUsed === 0);
  const parts: string[] = [];
  if (used.length)
    parts.push(
      `From stock – received bars given to this order: ${used
        .map((u) => `${u.source}: ${u.barsUsed} of ${u.bars} bar${u.bars === 1 ? '' : 's'} → ${u.pieces.map((p) => `${p.markNo} ${p.lengthMm} mm × ${p.pcs}`).join(', ')}`)
        .join('; ')} – netted off this indent (lot allocation).`,
    );
  if (idle.length) parts.push(`Received bars given to this order but no open piece fits: ${idle.map((u) => `${u.source} (${u.bars} bar${u.bars === 1 ? '' : 's'})`).join('; ')} – not counted.`);
  return parts.length ? parts.join(' ') : null;
}

/** Row of the "Received bars given to this order" block (Generate indent window). barsUsed / pieces null = not planned. */
export interface ReceivedBarRow {
  source: string;
  section: string;
  lengthMm: number;
  bars: number;
  barsUsed: number | null;
  pieces: number | null;
}

export function receivedBarRows(uses: ReceivedUse[] | null | undefined, given: ReceivedBars[] = []): ReceivedBarRow[] {
  if (uses) return uses.filter((u) => u.bars > 0).map((u) => ({ source: u.source, section: u.sectionLabel, lengthMm: u.lengthMm, bars: u.bars, barsUsed: u.barsUsed, pieces: u.pieces.reduce((a, p) => a + p.pcs, 0) }));
  return given.filter((b) => b.bars > 0).map((b) => ({ source: b.source, section: b.sectionLabel, lengthMm: b.lengthMm, bars: b.bars, barsUsed: null, pieces: null }));
}

/** Pieces netted per mark (R96 indent check: the indent need only make the rest). */
export function receivedPiecesByMark(uses: Pick<ReceivedUse, 'pieces'>[] | undefined): { markNo: string; pcs: number }[] {
  return (uses ?? []).flatMap((u) => u.pieces.map((p) => ({ markNo: p.markNo, pcs: p.pcs })));
}

// ---------------------------------------------------------------- pin on issue (no moving afterwards)

export const countedReason = (indentNo: string, bars: number) => `Counted on indent ${indentNo} – ${bars} bar${bars === 1 ? '' : 's'} netted off`;

/** Indent no. a COUNTED row was pinned for ("Counted on indent IND-12-3 …"); null when none is named. */
export function countedIndentNo(reason: string | null | undefined): string | null {
  return /IND-\d+-\d+/.exec(String(reason ?? ''))?.[0] ?? null;
}

/**
 * Issue check: every lot the draft counted must still give the order at least those bars (else the draft is stale).
 * `now` = bars counted for the order today (receivedBarsFor), per lot. Returns the problems in words.
 */
export function countedStillThere(counted: Pick<ReceivedUse, 'lotId' | 'barsUsed' | 'source'>[], now: Map<number, number>): string[] {
  return counted
    .filter((c) => c.barsUsed > 0 && (now.get(c.lotId) ?? 0) < c.barsUsed)
    .map((c) => `${c.source}: the draft counted ${c.barsUsed} bar${c.barsUsed === 1 ? '' : 's'}, the order now has ${now.get(c.lotId) ?? 0}`);
}

/**
 * The order's rows on one lot after pinning `counted` bars: one COUNTED row + the rest of its share on its old basis
 * (MANUAL when the lot was re-allocated by hand, else PRIORITY). Total bars unchanged.
 */
export function pinRows(rows: { basis: string; bars: number }[], counted: number): { counted: number; rest: { basis: string; bars: number } | null } {
  const total = rows.reduce((a, r) => a + Math.max(0, r.bars), 0);
  const pin = Math.max(0, Math.min(total, Math.floor(counted)));
  const restBars = total - pin;
  const basis = rows.some((r) => r.basis === 'MANUAL') ? 'MANUAL' : 'PRIORITY';
  return { counted: pin, rest: restBars > 0 ? { basis, bars: restBars } : null };
}
