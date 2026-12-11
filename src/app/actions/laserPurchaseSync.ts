'use server';

import { write } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { syncLaserPurchaseNow } from '@/modules/legacy/server/laserPurchaseSync';

// Rule 245 (Puja 11-12-2026, "connect the gsheet directly"): "Sync now" on Sales › Project purchase history (Laser) –
// Admin only; runs the job laser-purchase-sync (logged on Admin › Scheduler and in edit_logs).
export async function syncLaserPurchaseSheetAction() {
  return write((u) => syncLaserPurchaseNow(u), { roles: ADMIN_ROLES, fallback: 'Google Sheet sync failed' });
}
