// Drawing for approval: client-safe status constants (no pdf-lib). See approvalDrawing.ts.

export const APPROVAL_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'COMMENTS'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const APPROVAL_LABEL: Record<ApprovalStatus, string> = {
  DRAFT: 'Draft (not submitted)',
  SUBMITTED: 'Submitted – awaiting client approval',
  APPROVED: 'Approved by client',
  COMMENTS: 'Client comments – revise',
};
/** Submitted drawings older than this are shown on the Control Tower. */
export const AWAITING_APPROVAL_DAYS = 7;
