import 'server-only';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { partDrawingsAfterReceiptNote } from '@/lib/rm/receiptDrawings';

/**
 * Backlog 1.9 (Puja 09-12-2026): once an order's material is indented (an ISSUED indent) and RM is received, its
 * missing part (production) drawings are generated automatically – the same function as the manual "Generate missing
 * production drawings" button, which stays. Called once per order per receipt save; never fails the receipt
 * (errors are logged and the receipt stands). Returns a short note for the user, or null.
 */
export async function autoPartDrawingsAfterReceipt(orderId: number, user: AuthUser): Promise<string | null> {
  try {
    const issued = await prisma.rmIndent.count({ where: { orderId, status: 'ISSUED' } });
    if (!issued) return null;
    const { generateMissingPartDrawings } = await import('@/modules/drawingmap/server/autoDrawings');
    const g = await generateMissingPartDrawings(orderId, user);
    return partDrawingsAfterReceiptNote(g.generated);
  } catch (e) {
    console.error('[rm receipt] auto part drawings', orderId, e);
    return null;
  }
}
