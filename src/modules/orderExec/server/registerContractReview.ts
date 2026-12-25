import 'server-only';
import { registerQueueApplier } from '@/modules/controls/server/approvalQueue';
import type { AuthUser } from '@/lib/auth/server';

// Rule 77 + 369 (Puja 25-12-2026): a submitted contract review with differences from our offer (or PO conditions
// not in the offer) goes to Puja through the Arpan relay as ONE queue item per order. Approve = review approved
// (same checks as the order set-up page); Return = review returned with the remark.
registerQueueApplier('contractreview', async (item, actor) => {
  if (!item.refId) return;
  const { decideReview } = await import('./setup');
  await decideReview(item.refId, item.approve, item.remark || (item.approve ? '' : 'Returned via approval queue'), actor as AuthUser);
  return item.approve ? 'Contract review approved.' : 'Contract review returned.';
});
