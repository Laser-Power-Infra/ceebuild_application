// BOM validated through AI (Puja 18-12-2026). Rules only here – the AI only reads the approved drawing (cached per file hash).

export type AiValidateStatus = 'VALIDATED' | 'DIFFERS' | 'RULES_OPEN' | 'PENDING_DRAWING' | 'NO_DRAWING';

export interface AiValidateInput {
  /** Open BOM rows (flags not fixed / accepted) and failed order checks. */
  openRows: number;
  checksFailed: number;
  /** Approved drawing files of the order. */
  drawings: number;
  /** Of those, drawings whose line list is known (capture or library). */
  drawingsRead: number;
  /** Mark-by-mark differences against the drawings read, and marks compared. */
  diffs: number;
  compared: number;
}

/** One decision: ✓ Correct only when the rules are clear AND every approved drawing was read AND nothing differs. */
export function aiValidateDecision(i: AiValidateInput): { status: AiValidateStatus; reason: string } {
  if (i.openRows > 0 || i.checksFailed > 0)
    return { status: 'RULES_OPEN', reason: `${i.openRows} row(s) and ${i.checksFailed} check(s) still open on the BOM tab` };
  if (i.drawings === 0) return { status: 'NO_DRAWING', reason: 'No approved drawing on the order – nothing to compare the BOM with' };
  if (i.drawingsRead < i.drawings) return { status: 'PENDING_DRAWING', reason: `${i.drawings - i.drawingsRead} of ${i.drawings} approved drawing(s) not read yet – being read by AI` };
  if (i.diffs > 0) return { status: 'DIFFERS', reason: `${i.diffs} difference(s) against the approved drawing` };
  if (i.compared === 0) return { status: 'DIFFERS', reason: 'No BOM mark matched a mark of the approved drawing' };
  return { status: 'VALIDATED', reason: `${i.compared} mark(s) match the approved drawing; BOM rules clear` };
}

export const AI_STATUS_LABEL: Record<AiValidateStatus, string> = {
  VALIDATED: 'Validated by AI',
  DIFFERS: 'AI: differs from the approved drawing',
  RULES_OPEN: 'AI: BOM rules still open',
  PENDING_DRAWING: 'AI: approved drawing being read',
  NO_DRAWING: 'AI: no approved drawing on the order',
};
