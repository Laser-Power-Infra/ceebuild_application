'use server';

import { write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { postDrillReceive } from '@/modules/stores/server/galvDrill';

// Galvanising receive drill (FAC-01, 03-12-2026 r4): one post per lot + IN challan; edits = galv.edit (shop floor).
export async function postDrillReceiveAction(input: unknown) {
  return write((user) => postDrillReceive(input, user), { roles: rolesWith('galv.edit') });
}
