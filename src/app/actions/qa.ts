'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { addFabRelease, closeNcr, listCheckLines, listNcrs, raiseNcr, saveCheckLine, voidFabRelease, voidNcr } from '@/modules/qa/server/phase2';
import { addQaRecord, getOrderCompliance, listInstruments, saveInstrument, voidQaRecord } from '@/modules/qa/server/service';

const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const qa = { roles: rolesWith('qa.edit') };

export async function getOrderComplianceAction(orderId: unknown) {
  return read(() => getOrderCompliance(toId(orderId, 'order')));
}

export async function addQaRecordAction(orderId: unknown, input: unknown) {
  return write((user) => addQaRecord(toId(orderId, 'order'), obj(input), user), qa);
}

export async function voidQaRecordAction(id: unknown, reason: unknown) {
  return write((user) => voidQaRecord(toId(id, 'record'), reason, user), qa);
}

export async function listInstrumentsAction() {
  return read(() => listInstruments());
}

export async function saveInstrumentAction(input: unknown) {
  return write((user) => saveInstrument(obj(input), user), qa);
}

// ------------------------------------------------------------------ QA phase 2

export async function listCheckLinesAction() {
  return read(() => listCheckLines());
}

export async function saveCheckLineAction(input: unknown) {
  return write((user) => saveCheckLine(obj(input), user), { roles: ADMIN_ROLES });
}

export async function listNcrsAction(filter: unknown) {
  const f = obj(filter);
  return read(() => listNcrs({ orderId: f.orderId ? toId(f.orderId, 'order') : null, status: typeof f.status === 'string' ? f.status : null }));
}

export async function raiseNcrAction(orderId: unknown, input: unknown) {
  return write((user) => raiseNcr(toId(orderId, 'order'), obj(input), user), qa);
}

export async function closeNcrAction(id: unknown, input: unknown) {
  return write((user) => closeNcr(toId(id, 'NCR'), obj(input), user), qa);
}

export async function voidNcrAction(id: unknown, reason: unknown) {
  return write((user) => voidNcr(toId(id, 'NCR'), reason, user), { roles: ADMIN_ROLES });
}

export async function addFabReleaseAction(orderId: unknown, input: unknown) {
  return write((user) => addFabRelease(toId(orderId, 'order'), obj(input), user), { roles: ADMIN_ROLES });
}

export async function voidFabReleaseAction(id: unknown, reason: unknown) {
  return write((user) => voidFabRelease(toId(id, 'release'), reason, user), { roles: ADMIN_ROLES });
}
