'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan } from '@/lib/useCanEdit';
import { applyCaptureToItem, generateBom, generateDrawings, listCaptures, releaseCapture, rerunCapture, saveCaptureInput, updateBomLine, uploadDrawing, validateCapture } from '@/modules/drawingCapture/server/service';

const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
const EDIT = { roles: rolesWith('drawingBom.edit') };
const VALIDATE = { roles: rolesWith('drawingBom.validate') };

export async function listCapturesAction(orderId: unknown) {
  return read(() => listCaptures({ orderId: toId(orderId, 'order') }));
}

/** Offer stage: drawing captures of a docket item (the enquiry drawing / GTP). */
export async function listItemCapturesAction(itemId: unknown) {
  return read(async () => {
    await assertCan('costing.view');
    return listCaptures({ itemId: toId(itemId, 'item') });
  });
}

/** Offer stage: the capture's DRAFT BOM becomes the docket item's BOM (new version, logged). */
export async function applyCaptureToItemAction(id: unknown) {
  return write((user) => applyCaptureToItem(toId(id, 'capture'), user), EDIT);
}

/** Upload an approved drawing / GTP (PDF or image) against an order; the AI reading runs right away. */
export async function uploadDrawingAction(form: FormData) {
  return write(
    async (user) => {
      const file = form.get('file');
      if (!(file instanceof File)) throw new UserError('Choose the drawing / GTP file (PDF or image).');
      const target = form.get('itemId') ? { itemId: toId(form.get('itemId'), 'item') } : { orderId: toId(form.get('orderId'), 'order') };
      return uploadDrawing(target, { name: file.name, type: file.type, buffer: Buffer.from(await file.arrayBuffer()) }, user);
    },
    { ...EDIT, fallback: 'Upload failed' },
  );
}
export async function rerunCaptureAction(id: unknown) {
  return write((user) => rerunCapture(toId(id, 'capture'), user), { ...EDIT, fallback: 'AI reading failed' });
}
export async function saveCaptureInputAction(id: unknown, input: unknown) {
  return write((user) => saveCaptureInput(toId(id, 'capture'), obj(input), user), EDIT);
}
export async function generateCaptureBomAction(id: unknown) {
  return write((user) => generateBom(toId(id, 'capture'), user), EDIT);
}
/** BOM line corrections: office editors and production (Satya's corrections update the BOM, logged). */
export async function updateCaptureBomLineAction(id: unknown, mark: unknown, input: unknown) {
  return write((user) => updateBomLine(toId(id, 'capture'), String(mark ?? ''), obj(input), user), VALIDATE);
}
export async function generateCaptureDrawingsAction(id: unknown) {
  return write((user) => generateDrawings(toId(id, 'capture'), user), EDIT);
}
export async function validateCaptureAction(id: unknown, remarks: unknown) {
  return write((user) => validateCapture(toId(id, 'capture'), String(remarks ?? ''), user), VALIDATE);
}
export async function releaseCaptureAction(id: unknown, replaceBom: unknown) {
  return write((user) => releaseCapture(toId(id, 'capture'), replaceBom === true, user), EDIT);
}
