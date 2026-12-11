'use server';

import { ADMIN_ROLES } from '@/lib/auth/server';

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
  // Management 11-12-2026: releasing a held line is HO's (Admin) – others send it from the order's Holds tab.
  return write((user) => confirmSupply(toId(pieceId, 'line'), ref, user), { roles: ADMIN_ROLES });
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

// ---- Rule 217: assembly drawing annexure (every order) – factory validation of an AD, annexure links
/** Satya validates one assembly drawing revision (parts-list sheet / AD-00 / drawn AD). */
export async function validateAssemblyDrawingAction(fileId: unknown, remarks: unknown) {
  const { validateAssemblyDrawing } = await import('@/modules/assembly/server/annex');
  return write((user) => validateAssemblyDrawing(toId(fileId, 'drawing'), remarks, user), { roles: rolesWith('parts.validate'), fallback: 'Could not validate the assembly drawing' });
}

/** Annexure link of the order ("Assembly & part drawing annexure – <PO>") with its counts. */
export async function annexLinkStateAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    const { annexLinkState } = await import('@/modules/assembly/server/annex');
    return annexLinkState(toId(orderId, 'order'));
  });
}

// ---- WP4: ADs to Drive (n8n) + link mail on the order's Drawings thread
export async function adDriveStateAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    const { adDriveState } = await import('@/modules/assembly/server/drive');
    return adDriveState(toId(orderId, 'order'));
  });
}

export async function requestAdDriveUploadAction(orderId: unknown, input: unknown) {
  const { requestAdDriveUpload } = await import('@/modules/assembly/server/drive');
  return write((user) => requestAdDriveUpload(toId(orderId, 'order'), obj(input), user), { ...editors, fallback: 'Could not upload to Drive' });
}

export async function updateAdMailDraftAction(id: unknown, input: unknown) {
  const { updateAdMailDraft } = await import('@/modules/assembly/server/drive');
  return write((user) => updateAdMailDraft(toId(id, 'upload'), obj(input), user), editors);
}

export async function sendAdMailAction(id: unknown) {
  const { sendAdMail } = await import('@/modules/assembly/server/drive');
  return write((user) => sendAdMail(toId(id, 'upload'), {}, user), { ...editors, fallback: 'Could not send the mail' });
}

export async function markAdMailSentAction(id: unknown) {
  const { markAdMailSent } = await import('@/modules/assembly/server/drive');
  return write((user) => markAdMailSent(toId(id, 'upload'), user), editors);
}

export async function removeAdDriveShareAction(id: unknown) {
  const { removeAdDriveShare } = await import('@/modules/assembly/server/drive');
  return write((user) => removeAdDriveShare(toId(id, 'upload'), user), editors);
}
