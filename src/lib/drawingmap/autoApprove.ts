/**
 * Indent auto-approve (Puja 05-12-2026, automation list item 1). A part-list line on a draft indent is accepted
 * without Satya when every rule holds; otherwise it stays in the approval queue with the reasons. Pure – the server
 * loads the inputs.
 *
 *  A1 Drawing match   – no blocking drawing flag and an approved drawing no. on the line.
 *  A2 Standard weight – the section's kg/m is the LOCKED standard of the section master (IS 808 / IS 1239 / formula,
 *                       Admin-only) and the line weight is within ± Costing Master BOM_CHECK AUTO_APPROVE_WT_PCT of
 *                       kg/m × length × qty. Tolerance missing in the master = no auto-approve (never a constant).
 *  A3 No duplicate    – the mark is once on the BOM (same mark twice = Satya decides which one stands).
 *  A4 PO on file      – the order has a client PO no.
 *  A changed line (RECHECK: validated before, line / drawing revised since) always goes back to Satya.
 */

export interface AutoLine {
  markNo: string;
  sectionKey: string | null;
  lengthMm: number | null;
  totalQty: number | null;
  totalWtKg: number | null;
  blocking: boolean;
  approvedNo: string | null;
  validationState: string;
}

export interface AutoCtx {
  /** Section master row of the line's section (kg/m and whether it is the locked standard). */
  section: { kgPerM: number; locked: boolean } | null;
  /** Costing Master BOM_CHECK AUTO_APPROVE_WT_PCT on today's date; null = not set. */
  tolPct: number | null;
  /** How many lines of the same BOM carry this mark (1 = unique). */
  sameMarkCount: number;
  /** The order's client PO no. */
  poNumber: string | null;
}

export interface AutoResult {
  ok: boolean;
  /** Why the line is not auto-approved (empty when ok). */
  reasons: string[];
  /** Weight difference vs standard, % (null when it could not be worked out). */
  diffPct: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Normalised mark for the duplicate count ("sc-1 " = "SC-1"). */
export const markKey = (m: string) => m.replace(/\s+/g, '').toUpperCase();

export function autoApproveCheck(l: AutoLine, c: AutoCtx): AutoResult {
  const reasons: string[] = [];
  if (l.validationState === 'RECHECK') reasons.push('Changed after validation – Satya re-checks');
  // A1
  if (l.blocking) reasons.push('Drawing flag open');
  else if (!l.approvedNo) reasons.push('No approved drawing on the line');
  // A2
  let diffPct: number | null = null;
  if (!c.section) reasons.push('Section not in the section master');
  else if (!c.section.locked) reasons.push('Section kg/m not locked as standard');
  else if (c.tolPct === null) reasons.push('Auto-approve tolerance not set (Costing Master BOM_CHECK AUTO_APPROVE_WT_PCT)');
  else if (!l.lengthMm || !l.totalQty || !l.totalWtKg) reasons.push('Length / qty / weight missing');
  else {
    const std = (c.section.kgPerM * l.lengthMm * l.totalQty) / 1000;
    if (std <= 0) reasons.push('Standard weight is zero');
    else {
      diffPct = r2(((l.totalWtKg - std) / std) * 100);
      if (Math.abs(diffPct) > c.tolPct) reasons.push(`Weight ${diffPct > 0 ? '+' : ''}${diffPct}% vs standard (limit ±${c.tolPct}%)`);
    }
  }
  // A3
  if (c.sameMarkCount > 1) reasons.push(`Mark ${l.markNo} appears ${c.sameMarkCount} times on the BOM`);
  // A4
  if (!String(c.poNumber ?? '').trim()) reasons.push('No client PO on the order');
  return { ok: reasons.length === 0, reasons, diffPct };
}
