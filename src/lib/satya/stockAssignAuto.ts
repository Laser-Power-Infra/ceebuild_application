/**
 * Stock assign requests – auto-approve on rules (Puja 09-12-2026: "Stock assign requests to be auto approved on logic;
 * if confusion it comes to me, or wastage more than 5 % comes to me").
 *
 * Pure: decides AUTO (applied through the same approve path as Puja's Approve button, recorded "Auto (rule)" and kept in
 * her review list – not OK = undone) or PUJA (stays pending, the reasons shown on the request). Rules only, no AI.
 *
 * AUTO only when ALL hold:
 *  - wastage (scrap %) of the request <= STOCK_ASSIGN_AUTO_MAX_SCRAP_PCT (plan_settings, default 5);
 *  - same section (no substitution) – or a substitution Puja approved for the order (payload.substitutionApproved, on
 *    record in section_substitutions; LCC_PLATES_STOCK_0912): then the pieces asked must not exceed the order's open
 *    pieces of the needed section(s); every other check still applies (wastage of a rip / trim included);
 *  - the order is live (not cancelled / closed), its latest BOM is validated (CORRECT) and no BOM line of the section
 *    is on supply hold (client confirmation awaited);
 *  - the requested bars <= the bars the order's open pieces still need (no over-assignment);
 *  - the row is still free (active, not assigned, not "Not to be cut", enough bars) – a reassignment always goes to Puja;
 *  - the row is not a kept row (e.g. Flat 75x6 6000 × 7 kept for OZ26826-003);
 *  - the request is not marked "Puja decides" (payload.pujaDecides – e.g. surplus of another order's reserved stock);
 *  - no confusion: no other pending request on the same row, and no other order fits the same bars within
 *    STOCK_ASSIGN_TIE_PCT (default 1) percentage points of scrap with an equal or higher priority.
 */

export interface StockAssignAutoSettings {
  /** Wastage above this % goes to Puja (plan_settings.stock_assign_auto_max_scrap_pct, default 5). */
  maxScrapPct: number;
  /** Another order within this many percentage points of scrap = confusion (plan_settings.stock_assign_tie_pct, default 1). */
  tiePct: number;
}
export const STOCK_ASSIGN_AUTO_DEFAULTS: StockAssignAutoSettings = { maxScrapPct: 5, tiePct: 1 };

export interface AutoCandidate {
  orderId: number;
  poNumber: string;
  scrapPct: number;
  piecesPerBar: number;
  /** Open pieces of the section that fit the bar, less pieces already reserved / asked for the order. */
  openPcs: number;
  /** Production priority rank: 1 High, 2 Normal, 3 Low (null = Normal). */
  rank: number | null;
}

export interface StockAssignAutoIn {
  requestId: number;
  orderId: number | null;
  /** Bars asked for. */
  bars: number;
  /** Wastage % written on the request (null = not given). */
  scrapPct: number | null;
  /** Substitution named on the request (another section supplying the needed one). */
  substitution: string | null;
  /** The row the request was raised on: null = no longer in the store. */
  row: { active: boolean; qty: number; reservedIndentNo: string | null; notToCut: string | null } | null;
  /** fromIndent of the request (null = free stock). */
  fromIndent: string | null;
  order: { exists: boolean; cancelStatus: string | null; bomStatus: string | null; supplyHoldMarks: string[] };
  /** Orders that can use the bar now (assignCandidates, ungated open demand), this order included when it fits. */
  candidates: AutoCandidate[];
  /** Other pending requests (stock assign / entry delete) on the same row. */
  otherPendingIds: number[];
  /** Kept row note (null = not kept). */
  kept: string | null;
  /**
   * Request marked for Puja only (payload.pujaDecides, e.g. FLAT50X6_SURPLUS_0912 "transfer from another order's
   * reserved stock – Puja decides"): never auto-approved, whatever the other rules say. null / absent = not marked.
   */
  pujaOnly?: string | null;
  /**
   * Substitution approved by Puja for this order (payload.substitutionApproved, found in section_substitutions):
   * the substitution is then no reason; the need check compares the pieces asked with the order's open pieces of the
   * needed section(s) (the bar's own section is not the order's). null / absent = not approved.
   */
  substitutionApproved?: { note: string; askedPcs: number; openPcs: number } | null;
  /** Priority rank of the order (1 High, 2 Normal, 3 Low) when it is not among the candidates (substitution). */
  orderRank?: number | null;
}

export interface StockAssignAutoOut {
  auto: boolean;
  reasons: string[];
  /** Plain words: what decided it (written on the request / edit_logs). */
  rule: string;
  /** Scrap % used for the decision. */
  scrapPct: number | null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const rk = (n: number | null) => n ?? 2;

/** Bars the order still needs for its open pieces at the given pieces per bar. */
export function barsNeeded(openPcs: number, piecesPerBar: number): number {
  if (!(openPcs > 0) || !(piecesPerBar > 0)) return 0;
  return Math.ceil(openPcs / piecesPerBar);
}

/**
 * Pieces of a bar for a list of open pieces (first fit, longest first) – same rule as assignCandidates.
 * usableMm = bar length less the end allowance; kerf between cuts.
 */
export function fitPieces(usableMm: number, pieces: { lengthMm: number; open: number }[], kerfMm: number): { pcs: number; usedMm: number } {
  const left = pieces.map((p) => ({ ...p })).sort((a, b) => b.lengthMm - a.lengthMm);
  let rem = usableMm;
  let n = 0;
  for (const p of left) {
    while (p.open > 0 && p.lengthMm > 0 && rem >= p.lengthMm + (n ? kerfMm : 0)) {
      rem -= p.lengthMm + (n ? kerfMm : 0);
      p.open--;
      n++;
    }
  }
  return { pcs: n, usedMm: usableMm - rem };
}

export function decideStockAssign(x: StockAssignAutoIn, s: StockAssignAutoSettings = STOCK_ASSIGN_AUTO_DEFAULTS): StockAssignAutoOut {
  const reasons: string[] = [];
  const me = x.orderId ? x.candidates.find((c) => c.orderId === x.orderId) ?? null : null;
  const scrap = x.scrapPct !== null && Number.isFinite(x.scrapPct) ? x.scrapPct : me ? me.scrapPct : null;

  // The row
  if (!x.row || !x.row.active || x.row.qty <= 0) reasons.push('Stock row no longer in the store');
  else {
    if ((x.row.reservedIndentNo ?? null) !== (x.fromIndent ?? null)) reasons.push('Stock changed since the request (assigned meanwhile)');
    else if (x.fromIndent) reasons.push(`Reassignment from ${x.fromIndent} – not free stock`);
    if (x.row.notToCut) reasons.push(`Row on hold – not to be cut: ${x.row.notToCut}`);
    if (x.bars > x.row.qty) reasons.push(`Asks ${x.bars} bars, the row has ${x.row.qty}`);
  }
  if (x.kept) reasons.push(`Kept row: ${x.kept}`);
  if (x.pujaOnly) reasons.push(`Puja decides: ${x.pujaOnly}`);
  if (x.otherPendingIds.length) reasons.push(`Confusion: another request pending on the same row (${x.otherPendingIds.map((i) => `#${i}`).join(', ')})`);

  // The order
  if (!x.orderId || !x.order.exists) reasons.push('Order not found');
  else {
    if (x.order.cancelStatus) reasons.push(`Order not live (${x.order.cancelStatus})`);
    if (x.order.bomStatus !== 'CORRECT') reasons.push(x.order.bomStatus ? 'BOM not validated (draft)' : 'No BOM');
    if (x.order.supplyHoldMarks.length) reasons.push(`Supply hold – client confirmation awaited (${x.order.supplyHoldMarks.slice(0, 5).join(', ')})`);
  }
  const subOk = !!x.substitution && !!x.substitutionApproved;
  if (x.substitution && !subOk) reasons.push(`Substitution: ${x.substitution}`);
  if (subOk && x.orderId && x.order.exists) {
    const a = x.substitutionApproved!;
    if (!(a.askedPcs > 0)) reasons.push('Substitution request names no piece');
    else if (a.askedPcs > a.openPcs) reasons.push(`Over-assignment: ${a.askedPcs} pcs asked, open pieces of the needed section ${a.openPcs}`);
  }

  // Wastage
  if (scrap === null) reasons.push('Wastage not known');
  else if (scrap > s.maxScrapPct) reasons.push(`Wastage ${r1(scrap)} % > ${s.maxScrapPct} %`);

  // Need of the order
  if (x.orderId && x.order.exists && !x.substitution) {
    if (!me) reasons.push('Over-assignment: the order has no open piece of this section that fits this length');
    else {
      const need = barsNeeded(me.openPcs, me.piecesPerBar);
      if (x.bars > need) reasons.push(`Over-assignment: ${x.bars} bars asked, open pieces need ${need}`);
    }
  }

  // Confusion: another order fits the same bars as well (scrap within the tie) at an equal or higher priority.
  if (scrap !== null) {
    const myRank = rk(me?.rank ?? x.orderRank ?? null);
    const rivals = x.candidates.filter((c) => c.orderId !== x.orderId && c.openPcs > 0 && c.scrapPct <= scrap + s.tiePct && rk(c.rank) <= myRank);
    for (const c of rivals.slice(0, 3)) reasons.push(`Confusion: ${c.poNumber} also fits at ${r1(c.scrapPct)} %`);
  }

  const auto = reasons.length === 0;
  const rule = auto
    ? `Auto-approved (rule, Puja 09-12-2026): wastage ${r1(scrap!)} % ≤ ${s.maxScrapPct} %, ${subOk ? `substitution approved (${x.substitutionApproved!.note}), pieces within open need` : 'same section'}, live order with validated BOM, bars within open need, row free, no other order within ${s.tiePct} pt`
    : `To Puja: ${reasons.join('; ')}`;
  return { auto, reasons, rule, scrapPct: scrap };
}
