import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { manualPrices } from '@/lib/manualPrice';

/**
 * Costing screen fix 1 (Puja 28-11): an Admin approves or rejects manual (typed) prices, one line
 * or many at once, with remarks. Who and when are kept on the item and in the edit log. A rejected
 * line stays flagged and the offer cannot be frozen until it is re-priced and approved.
 */
export async function reviewManualPrices(itemIds: number[], decision: 'APPROVED' | 'REJECTED', remarks: string | null, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can approve or reject a manual price.');
  const ids = [...new Set(itemIds.filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
  if (!ids.length) throw new UserError('Choose the line(s) to approve or reject.');
  const note = remarks?.trim().slice(0, 500) || null;
  if (decision === 'REJECTED' && !note) throw new UserError('Give the remarks for the rejection.');
  const items = await prisma.itemTable.findMany({ where: { id: { in: ids } } });
  const manual = await manualPrices(items);
  const target = items.filter((i) => manual[i.id]);
  if (!target.length) throw new UserError('None of the chosen lines has a manual price.');
  const at = new Date();
  await prisma.$transaction(async (tx) => {
    for (const i of target) {
      await tx.itemTable.update({ where: { id: i.id }, data: { priceReview: decision, priceReviewRemarks: note, priceApprovedBy: user.name, priceApprovedAt: at } as Prisma.ItemTableUncheckedUpdateInput });
      await tx.editLog.create({
        data: {
          tableName: 'iteam-table',
          recordId: i.id,
          fieldName: 'priceReview',
          oldValue: (i as { priceReview?: string | null }).priceReview ?? (i.priceApprovedBy ? 'APPROVED' : 'PENDING'),
          newValue: `${decision} – manual price Rs ${i.price}/${i.uomOfQtn ?? i.uom ?? ''}${note ? ` – ${note}` : ''}`,
          ...auditUser(user),
        },
      });
    }
  });
  return { updated: target.length, skipped: ids.length - target.length };
}
