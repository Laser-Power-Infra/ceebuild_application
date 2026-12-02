import 'server-only';
import { registerQueueApplier } from '@/modules/controls/server/approvalQueue';
import { applyQueryDecision } from './service';

// Puja's Approve / Reject of a drawing clarification letter in the approval queue applies at once
// (decisions taken elsewhere, e.g. the WhatsApp link, are read back when the validation page opens).
registerQueueApplier('drawing_query', async (item, actor) => {
  if (item.refTable !== 'drawing_client_queries' || !item.refId) return;
  return (await applyQueryDecision(item.refId, item.approve, item.remark || null, { id: actor.id, name: actor.name })) ?? undefined;
});
