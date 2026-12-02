'use server';

import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan } from '@/lib/useCanEdit';
import { addScrapEntry, contractorQualityReport, deleteScrapEntry, setAllowedPct, setReworkContractor } from '@/modules/vendor/server/contractorQuality';

const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

// Contractor quality (Puja 01-12-2026, items 18 / 20, D29): view vendors.view; entries orders.edit; allowed % Admin.
export async function contractorQualityAction(from: unknown, to: unknown) {
  return read(async () => {
    await assertCan('vendors.view');
    return contractorQualityReport(day(from), day(to));
  });
}
export async function setReworkContractorAction(reworkId: unknown, partyId: unknown) {
  return write((user) => setReworkContractor(toId(reworkId, 'rework'), partyId, user), { roles: rolesWith('orders.edit') });
}
export async function setAllowedPctAction(partyId: unknown, input: unknown) {
  return write((user) => setAllowedPct(toId(partyId, 'contractor'), input, user), { roles: ADMIN_ROLES });
}
export async function addScrapEntryAction(input: unknown) {
  return write((user) => addScrapEntry(input, user), { roles: rolesWith('orders.edit') });
}
export async function deleteScrapEntryAction(id: unknown) {
  return write((user) => deleteScrapEntry(toId(id, 'entry'), user), { roles: ADMIN_ROLES });
}
