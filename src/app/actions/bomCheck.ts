'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { assertCan } from '@/lib/useCanEdit';
import { bomCheckRun, decideBomCheck, docketBomCheck, runCheckNow } from '@/modules/bomCheck/server/query';
import { docketIdFor } from '@/modules/bomCheck/server/trigger';

// BOM auto-check (Puja 01-12-2026): report per docket, run now, Puja's Approve / Send back.

export async function docketBomCheckAction(docketId: unknown) {
  return read(async () => (await assertCan('costing.view'), docketBomCheck(toId(docketId, 'docket'))));
}

export async function bomCheckRunAction(runId: unknown) {
  return read(async () => (await assertCan('costing.view'), bomCheckRun(toId(runId, 'check'))));
}

export async function runBomCheckNowAction(docketId: unknown) {
  return write((user) => runCheckNow(toId(docketId, 'docket'), user));
}

/** From the item costing page: check the docket of this BOM now (replaces the manual "Confirm BOM"). */
export async function runBomCheckForBomAction(bomId: unknown) {
  return write(async (user) => {
    const docketId = await docketIdFor({ bomId: toId(bomId, 'BOM') });
    if (!docketId) throw new UserError('This BOM is not linked to a docket.');
    return { docketId, ...(await runCheckNow(docketId, user)) };
  });
}

export async function decideBomCheckAction(runId: unknown, decision: unknown, remarks: unknown, override?: unknown) {
  const d = decision === 'APPROVE' ? 'APPROVE' : decision === 'SEND_BACK' ? 'SEND_BACK' : null;
  return write(
    (user) => {
      if (!d) throw new UserError('Approve or send back?');
      return decideBomCheck(toId(runId, 'check'), d, String(remarks ?? ''), user, { override: override === true });
    },
    { roles: ADMIN_ROLES },
  );
}
