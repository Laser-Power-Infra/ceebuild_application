'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan } from '@/lib/useCanEdit';
import { addEntry, orderRegister, pendingRegister, updateEntry } from '@/modules/approvals/server/register';

const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const editors = { roles: rolesWith('drawings.approve') };

/** Order -> Documents for approval. */
export async function orderRegisterAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return orderRegister(toId(orderId, 'order'));
  });
}

/** Company-wide pending list (all = include decided entries). */
export async function pendingRegisterAction(all?: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return pendingRegister({ all: all === true });
  });
}

export async function addRegisterEntryAction(input: unknown) {
  return write((user) => addEntry(obj(input), user), { ...editors, fallback: 'Could not add the entry' });
}

/** Status / approval ref / comments / approved copy (FormData). */
export async function updateRegisterEntryAction(form: FormData) {
  return write((user) => updateEntry(form, user), { ...editors, fallback: 'Could not update the entry' });
}
