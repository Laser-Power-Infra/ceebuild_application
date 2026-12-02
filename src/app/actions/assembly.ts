'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan } from '@/lib/useCanEdit';
import {
  assemblyWorkspace,
  autoAssignParts,
  confirmSupply,
  generateAssemblyDrawings,
  markAdsSent,
  saveSheetRegions,
  setLinesPrefix,
} from '@/modules/assembly/server/service';

const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const editors = { roles: rolesWith('drawings.edit') };

/** Item-wise assembly drawings of the order: approved sheets, tagged boxes, ADs, part nos. */
export async function assemblyWorkspaceAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return assemblyWorkspace(toId(orderId, 'order'));
  });
}

/** Save the boxes of one approved sheet page (FormData, with the page JPEG). */
export async function saveSheetRegionsAction(form: FormData) {
  return write((user) => saveSheetRegions(form, user), { ...editors, fallback: 'Could not save the boxes' });
}

export async function generateAssemblyDrawingsAction(orderId: unknown, opts: unknown) {
  const o = obj(opts);
  return write(
    (user) => generateAssemblyDrawings(toId(orderId, 'order'), user, { force: o.force === true, prefixes: Array.isArray(o.prefixes) ? o.prefixes.map(String) : undefined }),
    { ...editors, fallback: 'Could not generate the assembly drawings' },
  );
}

export async function autoAssignPartsAction(orderId: unknown) {
  return write((user) => autoAssignParts(toId(orderId, 'order'), user), editors);
}

export async function setLinesPrefixAction(orderId: unknown, pieceIds: unknown, prefix: unknown) {
  return write((user) => setLinesPrefix(toId(orderId, 'order'), pieceIds, prefix, user), editors);
}

export async function confirmSupplyAction(pieceId: unknown, ref: unknown) {
  return write((user) => confirmSupply(toId(pieceId, 'line'), ref, user), editors);
}

export async function markAdsSentAction(orderId: unknown, input: unknown) {
  return write((user) => markAdsSent(toId(orderId, 'order'), obj(input), user), editors);
}

/** BOM lines of the order on supply hold (DISCLAIMER, until the client confirms in writing). */
export async function supplyHoldAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    const { supplyHoldFor } = await import('@/modules/assembly/server/partNos');
    return supplyHoldFor(toId(orderId, 'order'));
  });
}
