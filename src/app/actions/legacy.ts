'use server';

import { read, write, cleanQuery, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { listDifferences, listDifferencesFacet, runDifferences, updateDifference } from '@/modules/legacy/server/differences';
import { listItems, listItemsFacet, setItemStatus } from '@/modules/legacy/server/items';
import { listHistory, listHistoryFacet, updateOpeningBalance } from '@/modules/legacy/server/history';

// Legacy data (Puja 30-11): legacy rows are read-only; only the review of a difference (status / remarks)
// and the confirmation of a "To verify" item can be changed, by an Admin, logged to edit_logs.

export async function listLegacyDiffsAction(query: unknown) {
  return read(() => listDifferences(cleanQuery(query)));
}

export async function listLegacyDiffsFacetAction(key: unknown, query: unknown) {
  return read(() => listDifferencesFacet(String(key), cleanQuery(query)));
}

export async function updateLegacyDiffAction(id: unknown, field: unknown, value: unknown) {
  return write((user) => updateDifference(toId(id, 'difference'), String(field), String(value ?? ''), user), { roles: ADMIN_ROLES });
}

export async function rerunLegacyDiffsAction() {
  return write((user) => runDifferences(user.name), { roles: ADMIN_ROLES, fallback: 'Difference run failed' });
}

export async function listLegacyItemsAction(query: unknown) {
  return read(() => listItems(cleanQuery(query)));
}

export async function listLegacyItemsFacetAction(key: unknown, query: unknown) {
  return read(() => listItemsFacet(String(key), cleanQuery(query)));
}

export async function setLegacyItemStatusAction(id: unknown, value: unknown) {
  return write((user) => setItemStatus(toId(id, 'item'), String(value ?? ''), user), { roles: ADMIN_ROLES });
}

// Legacy history (steps 8–13, 15): read-only tables. Only the physical confirmation of a provisional
// job-work opening balance (status / remarks) is editable, by an Admin, logged to edit_logs.
export async function listLegacyHistoryAction(view: unknown, query: unknown) {
  return read(() => listHistory(String(view), cleanQuery(query)));
}

export async function listLegacyHistoryFacetAction(view: unknown, key: unknown, query: unknown) {
  return read(() => listHistoryFacet(String(view), String(key), cleanQuery(query)));
}

export async function updateOpeningBalanceAction(id: unknown, field: unknown, value: unknown) {
  return write((user) => updateOpeningBalance(toId(id, 'opening balance'), String(field), String(value ?? ''), user), { roles: ADMIN_ROLES });
}
