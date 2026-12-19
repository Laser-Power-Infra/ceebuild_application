'use server';

import { read, toId, write } from '@/lib/actionResult';
import { getSessionUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { cleanChangeSet } from '@/lib/drawingValidation/data';
import {
  approveParts,
  dvValidationList,
  askClientPart,
  commentPart,
  modifyPart,
  partApprovalView,
  confirmRouteA,
  draftClientQuery,
  dvOrders,
  editQuery,
  orderValidationView,
  recordClientReply,
  rejectRequest,
  requestChange,
  resolveFromReply,
  setGateOverride,
  submitQuery,
  undoValidation,
  validateDrawing,
  validateSheet,
} from '@/modules/drawingValidation/server/service';
import { generateMissingPartDrawings } from '@/modules/drawingmap/server/autoDrawings';

// Drawing validation (spec section 2, 02-12-2026 r2). Validate / modify: Satya (parts.validate = Admin +
// Production). Client query letters and replies: shop floor + office editors (production.edit). Puja approves
// the letter in the approval queue (controls). Gate override: Admin only (checked again in the service).

const VALIDATORS = rolesWith('parts.validate');
const SHOP = rolesWith('production.edit');
const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;

export async function dvOrdersAction() {
  return read(() => dvOrders(), 'Could not load the orders');
}

export async function dvOrderAction(orderId: unknown) {
  return read(() => orderValidationView(toId(orderId, 'order')), 'Could not load the drawings');
}

export async function dvGeneratePartDrawingsAction(orderId: unknown) {
  return write((u) => generateMissingPartDrawings(toId(orderId, 'order'), u), { roles: SHOP, fallback: 'Could not generate the part drawings' });
}

export async function dvValidateAction(input: unknown) {
  const i = obj(input);
  return write((u) => validateDrawing({ orderId: toId(i.orderId, 'order'), unitKind: i.unitKind === 'GA' ? 'GA' : 'PART', key: String(i.key ?? ''), remarks: i.remarks }, u), { roles: VALIDATORS, fallback: 'Could not validate the drawing' });
}

export async function dvUndoValidationAction(validationId: unknown, reason: unknown) {
  return write((u) => undoValidation(toId(validationId, 'validation'), reason, u), { roles: VALIDATORS, fallback: 'Could not take the validation back' });
}

export async function dvRequestChangeAction(input: unknown) {
  const i = obj(input);
  const changes = cleanChangeSet(i.changes);
  return write((u) => requestChange({ orderId: toId(i.orderId, 'order'), mark: String(i.mark ?? ''), comment: i.comment, changes: Object.keys(changes).length ? changes : null }, u), { roles: VALIDATORS, fallback: 'Could not record the modification' });
}

/** Rule 271 (Puja 19-12-2026): holes typed on a part drawing whose holes were never captured. */
export async function dvAddHolesAction(input: unknown) {
  const i = obj(input);
  return write(
    async (u) => {
      const { addHolesForMark } = await import('@/modules/drawingmap/server/addHoles');
      return addHolesForMark({ orderId: toId(i.orderId, 'order'), mark: String(i.mark ?? ''), text: String(i.text ?? ''), face: i.face ? String(i.face) : null, basis: String(i.basis ?? ''), samePart: i.samePart !== false }, u);
    },
    { roles: VALIDATORS, fallback: 'Could not add the holes' },
  );
}

export async function dvConfirmRouteAAction(requestId: unknown) {
  return write((u) => confirmRouteA(toId(requestId, 'request'), u), { roles: VALIDATORS, fallback: 'Could not make the new revision' });
}

export async function dvRejectRequestAction(requestId: unknown, reason: unknown) {
  return write((u) => rejectRequest(toId(requestId, 'request'), reason, u), { roles: VALIDATORS, fallback: 'Could not withdraw the request' });
}

export async function dvDraftQueryAction(orderId: unknown) {
  return write((u) => draftClientQuery(toId(orderId, 'order'), u), { roles: SHOP, fallback: 'Could not draft the letter' });
}

export async function dvEditQueryAction(queryId: unknown, input: unknown) {
  const i = obj(input);
  return write((u) => editQuery(toId(queryId, 'query'), { subject: i.subject, body: i.body }, u), { roles: SHOP, fallback: 'Could not save the letter' });
}

export async function dvSubmitQueryAction(queryId: unknown) {
  return write((u) => submitQuery(toId(queryId, 'query'), u), { roles: SHOP, fallback: 'Could not send the letter for approval' });
}

export async function dvClientReplyAction(queryId: unknown, reply: unknown) {
  return write((u) => recordClientReply(toId(queryId, 'query'), reply, u), { roles: SHOP, fallback: 'Could not save the reply' });
}

export async function dvResolveAction(input: unknown) {
  const i = obj(input);
  const changes = cleanChangeSet(i.changes);
  return write((u) => resolveFromReply({ requestId: toId(i.requestId, 'request'), decision: i.decision, changes, note: i.note }, u), { roles: VALIDATORS, fallback: 'Could not apply the client\'s answer' });
}

export async function dvOverrideAction(input: unknown) {
  const i = obj(input);
  return write((u) => setGateOverride({ orderId: toId(i.orderId, 'order'), mark: String(i.mark ?? ''), reason: i.reason, remove: i.remove === true }, u), { roles: ['Admin'], fallback: 'Could not save the override' });
}

// ---- Order → Documents → Drawings & mapping: item-wise part drawing approval (user 04-12-2026).
// Viewing: any signed-in order viewer. Approve / Comment / Ask client: Admin and Satya only (checked in the service).
export async function partApprovalAction(orderId: unknown) {
  return read(async () => {
    const u = await getSessionUser();
    if (!u) throw new Error('Not signed in');
    return partApprovalView(toId(orderId, 'order'), u);
  }, 'Could not load the part drawings');
}
export async function approvePartsAction(orderId: unknown, marks: unknown) {
  return write((u) => approveParts(toId(orderId, 'order'), (Array.isArray(marks) ? marks : [marks]).map(String), u), { roles: VALIDATORS, fallback: 'Could not approve' });
}
export async function commentPartAction(orderId: unknown, mark: unknown, comment: unknown) {
  return write((u) => commentPart(toId(orderId, 'order'), String(mark ?? ''), comment, u), { roles: VALIDATORS, fallback: 'Could not save the comment' });
}
export async function askClientPartAction(orderId: unknown, mark: unknown, question: unknown) {
  return write((u) => askClientPart(toId(orderId, 'order'), String(mark ?? ''), question, u), { roles: VALIDATORS, fallback: 'Could not create the client query' });
}
export async function modifyPartAction(orderId: unknown, mark: unknown, changes: unknown, reason: unknown) {
  return write((u) => modifyPart(toId(orderId, 'order'), String(mark ?? ''), cleanChangeSet(changes), reason, u), { roles: VALIDATORS, fallback: 'Could not record the modification' });
}
/** Validate every matching mark of one approved sheet (Puja 06-12-2026); non-matching marks stay as exceptions. */
export async function validateSheetAction(orderId: unknown, sheetKey: unknown, except?: unknown) {
  const ticked = Array.isArray(except) ? except.map((m) => String(m ?? '').slice(0, 60)).slice(0, 500) : [];
  return write((u) => validateSheet(toId(orderId, 'order'), String(sheetKey ?? ''), u, ticked), { roles: VALIDATORS, fallback: 'Could not validate the sheet' });
}
export async function dvValidationListAction(orderId: unknown) {
  return read(async () => {
    const u = await getSessionUser();
    if (!u) throw new Error('Not signed in');
    return dvValidationList(u, Number(orderId) > 0 ? Number(orderId) : null);
  }, 'Could not load the drawings');
}
