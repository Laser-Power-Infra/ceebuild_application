'use server';

import { rolesWith } from '@/lib/auth/permissions';

import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import {
  approveCall,
  raiseCall,
  cancelCall,
  createCall,
  getOrderInspection,
  markSentManually,
  moveCall,
  recordMicc,
  recordResult,
  sendCall,
  updateCall,
  updateCallLine,
  updateOrderInspectionFields,
} from '@/modules/inspection/server/calls';
import { getInspectionSettings, updateInspectionSettings } from '@/modules/inspection/server/settings';

const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

export async function getOrderInspectionAction(orderId: unknown) {
  return read(() => getOrderInspection(toId(orderId, 'order')));
}
export async function updateOrderInspectionFieldsAction(orderId: unknown, input: unknown) {
  return write((user) => updateOrderInspectionFields(toId(orderId, 'order'), obj(input), user), { roles: rolesWith('inspectionCall.raise') });
}
export async function createInspectionCallAction(orderId: unknown, input: unknown) {
  return write((user) => createCall(toId(orderId, 'order'), obj(input), user), { roles: rolesWith('inspectionCall.raise'), fallback: 'Could not create the inspection call' });
}
export async function updateInspectionCallAction(id: unknown, input: unknown) {
  return write((user) => updateCall(toId(id, 'call'), obj(input), user), { roles: rolesWith('inspectionCall.raise') });
}
export async function updateInspectionCallLineAction(lineId: unknown, input: unknown) {
  return write((user) => updateCallLine(toId(lineId, 'line'), obj(input), user), { roles: rolesWith('inspectionCall.raise') });
}
/** Release (no Admin approval since 28-11): checklist all green; Admin may override red items with a remark. */
export async function approveInspectionCallAction(id: unknown, overrideNote: unknown) {
  return write((user) => approveCall(toId(id, 'call'), overrideNote, user), { roles: rolesWith('inspectionCall.raise') });
}
/** Factory: "Raise inspection call" → release + auto-send (fixed cc). */
export async function raiseInspectionCallAction(id: unknown, overrideNote: unknown) {
  return write((user) => raiseCall(toId(id, 'call'), overrideNote, user), { roles: rolesWith('inspectionCall.raise'), fallback: 'Could not raise the call' });
}
export async function moveInspectionCallAction(id: unknown, to: unknown, input: unknown) {
  return write((user) => moveCall(toId(id, 'call'), String(to ?? ''), obj(input), user), { roles: rolesWith('inspection.edit') });
}
export async function cancelInspectionCallAction(id: unknown, reason: unknown) {
  return write((user) => cancelCall(toId(id, 'call'), reason, user), { roles: rolesWith('inspectionCall.raise') });
}
export async function sendInspectionCallAction(id: unknown) {
  return write((user) => sendCall(toId(id, 'call'), user), { roles: rolesWith('inspectionCall.raise'), fallback: 'Could not send the call' });
}
export async function markInspectionCallSentAction(id: unknown, date: unknown) {
  return write((user) => markSentManually(toId(id, 'call'), date, user), { roles: rolesWith('inspectionCall.raise') });
}
export async function recordInspectionResultAction(id: unknown, input: unknown) {
  return write((user) => recordResult(toId(id, 'call'), obj(input), user), { roles: rolesWith('inspection.edit') });
}
export async function recordInspectionMiccAction(id: unknown, input: unknown) {
  return write((user) => recordMicc(toId(id, 'call'), obj(input), user), { roles: rolesWith('inspection.edit') });
}

export async function getInspectionSettingsAction() {
  return read(() => getInspectionSettings());
}
export async function updateInspectionSettingsAction(input: unknown) {
  return write((user) => updateInspectionSettings(obj(input), user), { roles: ADMIN_ROLES });
}
