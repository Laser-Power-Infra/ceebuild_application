'use server';

import { read, write, toId } from '@/lib/actionResult';
import { can, rolesWith } from '@/lib/auth/permissions';
import { assertCan, currentCan, currentRole } from '@/lib/useCanEdit';
import { galvaniserList } from '@/modules/vendor/server/galvOptions';
import { addLotLink, addZincIssue, deleteLotLink, deleteZincIssue, galvOverview, proposeLotSplit, setLotZincPct } from '@/modules/registers/server/galvLots';

// Galvanising lots + zinc issued (Puja / Satya 01-12-2026). View: registers.view (rates with money.view);
// edits: galv.edit (shop floor); a zinc rate is saved only by a role with money.view.

export async function galvOverviewAction() {
  return read(async () => {
    await assertCan('registers.view');
    const [ov, galvanisers] = await Promise.all([galvOverview(await currentCan('money.view')), currentRole().then((r) => galvaniserList(r))]);
    // Fix 20: the zinc-issue dropdown lists galvanisers with a GI master contract (Admin also "other").
    return { ...ov, galvanisers };
  });
}
export async function proposeLotSplitAction(inId: unknown) {
  return read(async () => {
    await assertCan('registers.view');
    return proposeLotSplit(toId(inId, 'IN challan'));
  });
}
export async function addLotLinkAction(input: unknown) {
  return write((user) => addLotLink(input, user), { roles: rolesWith('galv.edit') });
}
export async function deleteLotLinkAction(id: unknown) {
  return write((user) => deleteLotLink(toId(id, 'link'), user), { roles: rolesWith('galv.edit') });
}
export async function setLotZincPctAction(outId: unknown, pct: unknown) {
  return write((user) => setLotZincPct(toId(outId, 'lot'), pct, user), { roles: rolesWith('galv.edit') });
}
export async function addZincIssueAction(input: unknown) {
  return write(
    (user) => {
      const i = input && typeof input === 'object' ? { ...(input as Record<string, unknown>) } : {};
      if (!can(user.role, 'money.view')) i.rate = null;
      return addZincIssue(i, user);
    },
    { roles: rolesWith('galv.edit') },
  );
}
export async function deleteZincIssueAction(id: unknown) {
  return write((user) => deleteZincIssue(toId(id, 'zinc issue'), user), { roles: rolesWith('galv.edit') });
}
