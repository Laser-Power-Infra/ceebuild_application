'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { can, registerEditCap, registerViewCap } from '@/lib/auth/permissions';
import { currentRole } from '@/lib/useCanEdit';
import { diSheet, saveDiDispatch } from '@/modules/dispatch/server/diDispatch';

/** Dispatch by DI (rule 277): the DI's lines with balance + marks. */
export async function diSheetAction(diId: unknown) {
  return read(async () => {
    if (!can(await currentRole(), registerViewCap('dispatch'))) throw new UserError('Your account cannot view this.');
    return diSheet(toId(diId, 'DI'));
  });
}

/** Saves one dispatch + challan per vehicle. */
export async function saveDiDispatchAction(diId: unknown, trucks: unknown) {
  return write(async (user) => {
    if (!can(user.role, registerEditCap('dispatch'))) throw new UserError('Your account cannot make this change.');
    return saveDiDispatch(toId(diId, 'DI'), trucks, user);
  });
}
