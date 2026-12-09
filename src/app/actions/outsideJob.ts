'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import {
  addToBinManual,
  closeCard,
  createCard,
  jobWorkers,
  keywayBin,
  listCards,
  listChallans,
  listMarkOutside,
  listProcesses,
  orderChoices,
  partyBalances,
  recordCardOffcut,
  recordCheck,
  saveJobChallan,
  saveKeywayChallan,
  saveProcess,
  setMarkOutside,
  updateCard,
} from '@/modules/outsideJob/server/service';

// Outside job-work card (threading at G.M. Dalui) and the square bar keyway bin (Puja 01-12-2026).
// View: production.view. Cards / challans / checks / bin: production.edit (Satya). Process master: Admin.

const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
const EDIT = () => ({ roles: rolesWith('production.edit') });

export async function outsideOverviewAction(filter: unknown) {
  const f = obj(filter);
  return read(async () => {
    const [cards, balances, processes, parties, orders] = await Promise.all([
      listCards({ status: f.status === 'ALL' ? undefined : 'OPEN', orderId: Number(f.orderId) || null, q: typeof f.q === 'string' ? f.q : '' }),
      partyBalances(),
      listProcesses(),
      jobWorkers(),
      orderChoices(),
    ]);
    return { cards, balances, processes, parties, orders };
  });
}
export async function outsideChallansAction(kind: unknown) {
  return read(() => listChallans(typeof kind === 'string' && kind ? kind : undefined));
}
export async function markOutsideAction(orderId: unknown) {
  return read(() => listMarkOutside(toId(orderId, 'order')));
}
export async function keywayBinAction() {
  return read(() => keywayBin());
}

export async function setMarkOutsideAction(input: unknown) {
  return write((user) => setMarkOutside(obj(input), user), EDIT());
}
export async function createOutsideCardAction(input: unknown) {
  return write((user) => createCard(obj(input), user), { ...EDIT(), fallback: 'Could not create the card' });
}
export async function updateOutsideCardAction(input: unknown) {
  return write((user) => updateCard(obj(input), user), EDIT());
}
export async function closeOutsideCardAction(input: unknown) {
  return write((user) => closeCard(obj(input), user), EDIT());
}
export async function saveJobChallanAction(input: unknown) {
  return write(
    async (user) => {
      const i = obj(input);
      const r = await saveJobChallan(i, user);
      // Kanta slips of the vehicle (Puja 09-12-2026) go with the outside job-work challan.
      const { linkMovement } = await import('@/modules/factory/server/kantaSlips');
      await linkMovement(i.moveKey, 'OUTSIDE_CHALLAN', [r.id], user).catch(() => 0);
      return r;
    },
    { ...EDIT(), fallback: 'Could not save the challan' },
  );
}
export async function recordCheckAction(input: unknown) {
  return write((user) => recordCheck(obj(input), user), EDIT());
}
export async function addToKeywayBinAction(input: unknown) {
  return write((user) => addToBinManual(obj(input), user), { roles: rolesWith('stock.edit') });
}
export async function saveKeywayChallanAction(input: unknown) {
  return write((user) => saveKeywayChallan(obj(input), user), { roles: rolesWith('stock.edit'), fallback: 'Could not save the challan' });
}
export async function recordCardOffcutAction(input: unknown) {
  return write((user) => recordCardOffcut(obj(input), user), EDIT());
}
export async function saveOutsideProcessAction(input: unknown) {
  return write((user) => saveProcess(obj(input), user), { roles: ['Admin'] });
}
