'use server';

import { read, toId, write } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { addLaneOverride, docketsWithFreightChange, endLaneOverride, listAbnormalFreight, listLaneOverrides, reviewAbnormalFreight } from '@/modules/costing/server/freightReview';

/** Freight Master review (Puja 01-12-2026): abnormal trips, Admin lane overrides, dockets to re-cost. */
export async function freightReviewDataAction() {
  return read(async () => {
    const [abnormal, overrides, changed] = await Promise.all([listAbnormalFreight(), listLaneOverrides(), docketsWithFreightChange()]);
    return { abnormal, overrides, changed };
  });
}
export async function reviewAbnormalFreightAction(key: unknown, decision: unknown, note: unknown) {
  return write((user) => reviewAbnormalFreight(String(key ?? ''), String(decision ?? ''), note, user), { roles: ADMIN_ROLES });
}
export async function addLaneOverrideAction(input: unknown) {
  return write((user) => addLaneOverride(input && typeof input === 'object' ? (input as Record<string, unknown>) : {}, user), { roles: ADMIN_ROLES });
}
export async function endLaneOverrideAction(id: unknown) {
  return write((user) => endLaneOverride(toId(id, 'override'), user), { roles: ADMIN_ROLES });
}
