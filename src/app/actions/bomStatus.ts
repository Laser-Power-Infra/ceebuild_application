'use server';

import { read, UserError } from '@/lib/actionResult';
import { getSessionUser } from '@/lib/auth/server';
import { bomStatusFor } from '@/lib/bom/statusDb';
import type { BomStatus } from '@/lib/bom/chip';

/** BOM chip statuses for the orders shown on a screen – one call for all of them (no money in it). */
export async function bomStatusAction(orderIds: unknown) {
  return read(async (): Promise<BomStatus[]> => {
    if (!(await getSessionUser().catch(() => null))) throw new UserError('Please sign in.');
    const ids = (Array.isArray(orderIds) ? orderIds : [])
      .map((x) => Number(x))
      .filter((x) => Number.isInteger(x) && x > 0)
      .slice(0, 1000);
    return [...(await bomStatusFor(ids)).values()];
  }, 'BOM status not loaded');
}
