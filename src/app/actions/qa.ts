'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { addFabRelease, closeNcr, listCheckLines, listNcrs, raiseNcr, saveCheckLine, voidFabRelease, voidNcr } from '@/modules/qa/server/phase2';
import { addQaRecord, addQapInspection, getOrderCompliance, getOrderQapParams, listInstruments, saveInstrument, voidQaRecord } from '@/modules/qa/server/service';
import { attachEventFile, loadOrderParams, saveParamSetting, saveQapLineSampling, saveQapParam, voidInspectionEvent } from '@/modules/qap/server/params';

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

// Outside-cut receipt check for 4.1 (backlog 3.10, Puja 08-12-2026): QC records it, Admin voids.
export async function getOutsideCutAction(orderId: unknown) {
  return read(async () => {
    const { getOutsideCutView } = await import('@/modules/qa/server/outsideCut');
    return getOutsideCutView(toId(orderId, 'order'));
  });
}

export async function addOutsideCutCheckAction(orderId: unknown, input: unknown) {
  return write(async (user) => {
    const { addOutsideCutCheck } = await import('@/modules/qa/server/outsideCut');
    return addOutsideCutCheck(toId(orderId, 'order'), obj(input), user);
  }, qa);
}

export async function voidOutsideCutCheckAction(id: unknown, reason: unknown) {
  return write(async (user) => {
    const { voidOutsideCutCheck } = await import('@/modules/qa/server/outsideCut');
    return voidOutsideCutCheck(toId(id, 'check'), reason, user);
  }, { roles: ADMIN_ROLES });
}

// ------------------------------------------------------------------ QAP parameter engine (per QAP line)

export async function getOrderQapParamsAction(orderId: unknown) {
  return read(() => getOrderQapParams(toId(orderId, 'order')));
}

export async function addQapInspectionAction(orderId: unknown, input: unknown) {
  return write((user) => addQapInspection(toId(orderId, 'order'), obj(input), user), qa);
}

export async function attachQapInspectionFileAction(eventId: unknown, input: unknown) {
  const i = obj(input);
  return write((user) => attachEventFile(toId(eventId, 'record'), { key: i.key, name: i.name }, user), qa);
}

export async function voidQapInspectionAction(eventId: unknown, reason: unknown) {
  return write((user) => voidInspectionEvent(toId(eventId, 'record'), reason, user), qa);
}

/** Copy the nearest (or picked) master template's lines + parameters to the order. */
export async function loadOrderQapParamsAction(orderId: unknown, sourceSetId: unknown, replace: unknown) {
  return write((user) => loadOrderParams(toId(orderId, 'order'), sourceSetId, replace, user), qa);
}

/** Limits of one parameter (order copy: QA; master template: Admin, checked in the service). */
export async function saveQapParamAction(paramId: unknown, input: unknown) {
  return write((user) => saveQapParam(toId(paramId, 'parameter'), obj(input), user), qa);
}

export async function saveQapLineSamplingAction(lineId: unknown, input: unknown) {
  return write((user) => saveQapLineSampling(toId(lineId, 'line'), obj(input), user), qa);
}

export async function saveQapParamSettingAction(key: unknown, value: unknown) {
  return write((user) => saveParamSetting(key, value, user), { roles: ADMIN_ROLES });
}

// Puja 23-12-2026: production entries without an F-02 stage record – listed, and confirmed by the person who checked.
export async function pendingStageChecksAction() {
  return read(async () => (await import('@/modules/qa/server/stageConfirm')).pendingStageChecks());
}
export async function confirmStageChecksAction(input: unknown) {
  return write(async (user) => (await import('@/modules/qa/server/stageConfirm')).confirmStageChecks(obj(input), user), qa);
}
