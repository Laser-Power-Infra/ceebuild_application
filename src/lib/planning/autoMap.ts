// Daily production entry auto-mapping (Puja 28-11-2026). Pure.
//
// The shop floor gives machine + section + cut length + pieces. The planned job lines of that
// section and length (open orders, material in plant) are the candidates; pieces go to them in plan
// priority: job card sequence (lines on a started card first, oldest card first), then delivery date,
// then plan order. Pieces beyond the balance are "Excess – not required" (never allocated silently).

export interface MapCandidate {
  jobLineId: number;
  jobId: number;
  jobNo: string;
  orderId: number;
  poNumber: string;
  client: string | null;
  projectRef: string | null;
  state: string | null;
  markNo: string;
  memberName: string | null;
  drawingNo: string | null;
  drawingRev: string | null;
  sectionKey: string;
  lengthMm: number;
  /** Pieces still to do on this line for the entry's operation. */
  pending: number;
  /** Start time (ms) of the open job card of the job, null = no card started. */
  cardStartedAt: number | null;
  cardNo: string | null;
  /** Order delivery date (YYYY-MM-DD) or null. */
  deliveryDue: string | null;
  /** Held lines are shown but never allocated. */
  holdReason: string | null;
}

export interface Allocation {
  jobLineId: number;
  pieces: number;
}

export interface MapResult {
  /** Candidates in priority order with the pieces given to each (0 = none). */
  split: (MapCandidate & { pieces: number })[];
  allocated: number;
  excess: number;
  /** True when the split differs from the plan-priority split. */
  edited: boolean;
}

export function priorityOrder(c: MapCandidate[]): MapCandidate[] {
  return [...c].sort(
    (a, b) =>
      (a.cardStartedAt ?? Infinity) - (b.cardStartedAt ?? Infinity) ||
      (a.deliveryDue ?? '9999').localeCompare(b.deliveryDue ?? '9999') ||
      a.jobId - b.jobId ||
      a.jobLineId - b.jobLineId,
  );
}

/** Plan-priority split of `pieces` over the open (not held) candidates. */
export function autoSplit(cands: MapCandidate[], pieces: number): MapResult {
  let left = pieces;
  const split = priorityOrder(cands).map((c) => {
    const n = c.holdReason ? 0 : Math.max(0, Math.min(left, c.pending));
    left -= n;
    return { ...c, pieces: n };
  });
  return { split, allocated: pieces - left, excess: left, edited: false };
}

/**
 * The split as changed by hand (Satya). Every line gets at most its pending balance; held lines get
 * nothing; the total may not exceed the pieces. What is not allocated is excess.
 */
export function manualSplit(cands: MapCandidate[], pieces: number, chosen: Allocation[]): MapResult {
  const by = new Map(chosen.map((a) => [a.jobLineId, a.pieces]));
  for (const id of by.keys()) if (!cands.some((c) => c.jobLineId === id)) throw new Error(`Line ${id} is not a planned line of this section and length.`);
  const split = priorityOrder(cands).map((c) => {
    const n = by.get(c.jobLineId) ?? 0;
    if (!Number.isInteger(n) || n < 0) throw new Error(`${c.poNumber} / ${c.markNo}: pieces must be a whole number.`);
    if (n > 0 && c.holdReason) throw new Error(`${c.poNumber} / ${c.markNo} is on hold: ${c.holdReason}`);
    if (n > c.pending) throw new Error(`${c.poNumber} / ${c.markNo}: only ${c.pending} piece(s) still required.`);
    return { ...c, pieces: n };
  });
  const allocated = split.reduce((a, s) => a + s.pieces, 0);
  if (allocated > pieces) throw new Error(`The split (${allocated}) is more than the pieces entered (${pieces}).`);
  const auto = autoSplit(cands, pieces);
  const edited = auto.split.some((a) => a.pieces !== (by.get(a.jobLineId) ?? 0));
  return { split, allocated, excess: pieces - allocated, edited };
}

/** Bars of a job consumed after `piecesCut` pieces, for a pattern of `perBar` pieces per bar. */
export function barsConsumed(piecesCut: number, perBar: number, bars: number): number {
  if (perBar <= 0) return 0;
  return Math.min(bars, Math.ceil(piecesCut / perBar));
}

/** Weight kg of pieces x length x kg/m. */
export const piecesKg = (pieces: number, lengthMm: number, kgPerM: number | null) => (kgPerM === null ? null : Math.round(pieces * lengthMm * kgPerM) / 1000);
