'use server';

import { write, UserError } from '@/lib/actionResult';

// STUB (Puja 06-12-2026): the lot decision (Use / Debit note / Reject) is built by another task as
// `decideLotAction` in '@/app/actions/rm'. Until that is merged, the Flags to Puja buttons call this stub.
// When merging: delete this file and import decideLotAction from '@/app/actions/rm' in DailyPlanPage.tsx.

/** decision: 'USE' | 'DEBIT_NOTE' | 'REJECT'. */
export async function decideLotAction(lotId: unknown, decision: unknown, remark: unknown) {
  void lotId;
  void decision;
  void remark;
  return write<{ lotId: number; decision: string }>(async () => {
    throw new UserError('Lot decision is not built yet.');
  }, { roles: ['Admin'] });
}
