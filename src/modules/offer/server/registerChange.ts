import 'server-only';
import { prisma } from '@/lib/prisma';
import { registerQueueApplier } from '@/modules/controls/server/approvalQueue';

// Puja 25-12-2026: our-side BOM change with VA below the minimum – Approve = keep the offer (bear the margin);
// Return = a revised offer goes through the usual BOM check + VA rules (OFFER_AUTO_SEND decides the mail).
registerQueueApplier('offerchange', async (item, actor) => {
  if (!item.refId) return;
  const rows = await prisma.$queryRaw<{ docket_id: number; bom_check_run_id: number | null }[]>`SELECT docket_id, bom_check_run_id FROM offer_change_reviews WHERE id = ${item.refId}`;
  const r = rows[0];
  if (!r) return 'Review not found.';
  if (item.approve) return `Offer kept as sent (margin borne) – ${actor.name}.`;
  await prisma.$executeRaw`INSERT INTO offer_change_asked (docket_id, asked_by, note, created_by_name) VALUES (${r.docket_id}, 'PARTY', ${`Revised offer decided by ${actor.name}: ${item.remark}`.slice(0, 300)}, ${actor.name})`;
  const latest = await prisma.bomCheckRun.findFirst({ where: { docketId: r.docket_id }, orderBy: { id: 'desc' }, select: { id: true } });
  if (latest) {
    const { queueOffer } = await import('./send');
    queueOffer(r.docket_id, latest.id, 'PUJA_APPROVED', actor.name);
  }
  return `Revised offer queued through the offer rules (reason: ${item.remark}).`;
});

// Puja 25-12-2026: a regular item rate reply outside the checks – Approve = the rate goes into the Costing Master.
registerQueueApplier('regularrate', async (item, actor) => {
  if (!item.refId) return;
  const { applyRegularQuote } = await import('@/modules/costing/server/regularItems');
  return applyRegularQuote(item.refId, item.approve, actor);
});
