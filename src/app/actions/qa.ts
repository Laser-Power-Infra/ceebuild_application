'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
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
