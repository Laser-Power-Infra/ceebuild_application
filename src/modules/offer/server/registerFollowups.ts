import 'server-only';
import { registerQueueApplier } from '@/modules/controls/server/approvalQueue';

// Offer validity ended with no PO / reply (Puja 25-12-2026): Approve = keep the enquiry open (revised offer at today's
// rates through the normal checks), Return = close it (Lost – no response). Sent to Arpan by the relay (rule 320 / 369).
registerQueueApplier('offerkeep', async (item, actor) => {
  if (!item.refId) return;
  const { decideKeepOpen } = await import('./followups');
  return decideKeepOpen(item.refId, item.approve, item.remark || '', (actor as { name: string }).name);
});
