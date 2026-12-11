/**
 * Where indent lines are approved (Puja 11-12-2026, rule 230: "drafts – indents not issued – must not appear in Indent
 * lines to approve"). Pure – used by the order's RM Indent tab (src/modules/drawingmap/server/validation.ts
 * orderApprovalLines) and the tests.
 *
 * Workflow: a primary indent is issued only when every BOM line is approved (checkIndentGate → issueBlockers
 * "Unvalidated"), and a line can be approved only before the issue (acceptLines / Fix line refuse once a primary indent
 * is issued on the BOM; auto-approve skips it). So a draft's lines are approved on its order's own RM Indent tab
 * ("Lines to approve": Accept / Fix line / Run auto-approve), and "Indent lines to approve" lists issued indents only –
 * an issued indent is never changed, so it has no line left to approve there.
 */

export interface ScopeIndent {
  id: number;
  kind: string;
  status: string;
  bomUploadId: number | null;
}

/** Validation states still to approve (a validation that no longer stands = re-check). */
export const isLineToApprove = (validationState: string) => validationState === 'PENDING' || validationState === 'RECHECK';

/** A line can be approved only on a draft primary indent while pending / re-check; an issued indent is never changed. */
export const canApproveLine = (indent: { kind: string; status: string }, validationState: string) =>
  indent.kind === 'PRIMARY' && indent.status === 'DRAFT' && isLineToApprove(validationState);

/**
 * The draft whose lines the order's RM Indent tab approves: the order's latest draft primary indent (same pick as the
 * issue gate's queue); none for a cancelled order or when a primary indent is already issued on the same BOM (the
 * accept would be refused). Supplementary, cancelled and legacy indents are never approved line by line.
 */
export function draftToApprove<T extends ScopeIndent>(indents: readonly T[], opts: { cancelled?: boolean } = {}): T | null {
  if (opts.cancelled) return null;
  const primary = indents.filter((i) => i.kind === 'PRIMARY');
  const draft = primary.filter((i) => i.status === 'DRAFT').reduce<T | null>((best, i) => (!best || i.id > best.id ? i : best), null);
  if (!draft) return null;
  const issuedOnSameBom = primary.some((i) => i.status === 'ISSUED' && i.bomUploadId !== null && i.bomUploadId === draft.bomUploadId);
  return issuedOnSameBom ? null : draft;
}
