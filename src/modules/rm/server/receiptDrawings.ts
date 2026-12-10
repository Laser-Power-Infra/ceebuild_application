import 'server-only';
import type { AuthUser } from '@/lib/auth/server';
import { autoPartDrawingsOnEvent } from '@/modules/drawingmap/server/autoPartDrawingsHook';

/**
 * Backlog 1.9 (Puja 08/09-12-2026): once an order's material is indented and RM is received, its missing part
 * (production) drawings are generated automatically – now through the automatic path with the same rules as the
 * Maintenance job PART_DRAWINGS_1012 (RM scope, assembly-drawing gate, never a second drawing for a mark, data missing =
 * "cannot generate", no standard holes assumed), after the receipt has been saved and in the background
 * (src/modules/drawingmap/server/autoPartDrawings.ts). The manual "Generate missing production drawings" button stays.
 * Called once per order per receipt save; never fails the receipt. The result shows on the order's Drawings & mapping
 * tab ("Auto part drawings: last run …"), so no note is returned here.
 */
export async function autoPartDrawingsAfterReceipt(orderId: number, _user: AuthUser): Promise<string | null> {
  autoPartDrawingsOnEvent({ kind: 'RM_RECEIVED', orderId });
  return null;
}
