'use server';

import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES, getSessionUser, type AuthUser } from '@/lib/auth/server';
import type { Role } from '@/lib/auth/session';
import { adminDeleteEntry, entryDeleteStates, requestEntryDelete } from '@/modules/stores/server/entryDelete';

// Entry-level delete with Admin approval (Puja 07-12-2026): stores entries (store stock rows, RM inward lots) and
// factory production entries. kind = STORE_STOCK | RM_LOT | PROD_ENTRY (src/lib/stores/entryDelete.ts).

/** Everyone who enters stores / production data; the rule (maker / department head / Admin) is checked on the server. */
const MAKER_ROLES: Role[] = ['Admin', 'Management', 'User', 'Execution', 'Production', 'Purchase', 'QC', 'Accounts'];

/** Row states (Delete pending approval / rejected / deleted) and what this login may do. */
export async function entryDeleteStatesAction(kind: unknown, ids: unknown) {
  return read(async () => {
    const u = (await getSessionUser()) as AuthUser | null;
    if (!u) throw new Error('Please sign in.');
    return entryDeleteStates(kind, ids, u);
  });
}

/** "Request delete" (maker / department head / Admin) with a mandatory reason – nothing is deleted, Admin decides. */
export async function requestEntryDeleteAction(kind: unknown, id: unknown, reason: unknown) {
  return write((user) => requestEntryDelete(kind, toId(id, 'entry'), reason, user), { roles: MAKER_ROLES });
}

/** Admin only: direct (soft) delete with a reason – same used checks, logged in edit_logs + entry_deletes. */
export async function adminDeleteEntryAction(kind: unknown, id: unknown, reason: unknown) {
  return write((user) => adminDeleteEntry(kind, toId(id, 'entry'), reason, user), { roles: ADMIN_ROLES });
}
