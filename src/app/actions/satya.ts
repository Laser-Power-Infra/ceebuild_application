'use server';

import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { currentRole } from '@/lib/useCanEdit';
import { saveSatyaSetting, setOrderVehicleLoad } from '@/modules/satya/server/settings';
import { requestReassign } from '@/modules/satya/server/reassign';
import { requestStockScrap } from '@/modules/satya/server/scrap';
import { addCutPiece, openStockData, requestAllocation, verifyCutPiece } from '@/modules/satya/server/openStock';
import { closeStageCard, createStageCard, recordStageQty, stagePlanData } from '@/modules/satya/server/stages';
import { runInspectionTriggers } from '@/modules/satya/server/triggers';

// Satya's production-role app (spec 7A) + open stock for immediate start (spec 7D).
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const SHOP = { roles: rolesWith('production.edit') };

export async function stagePlanAction(stage: unknown, orderId: unknown) {
  return read(async () => stagePlanData(stage, Number(orderId) > 0 ? Number(orderId) : null, await currentRole()));
}
export async function createStageCardAction(input: unknown) {
  return write((user) => createStageCard(obj(input), user), SHOP);
}
export async function recordStageQtyAction(input: unknown) {
  return write((user) => recordStageQty(obj(input), user), SHOP);
}
export async function closeStageCardAction(id: unknown, reason: unknown, cancel: unknown) {
  return write((user) => closeStageCard(toId(id, 'card'), reason, cancel === true, user), SHOP);
}
export async function requestReassignAction(input: unknown) {
  return write((user) => requestReassign(obj(input), user), SHOP);
}
/** "Cut – not assigned" row → Scrap request (Puja approves; square bar refused – keyway bin). */
export async function requestStockScrapAction(input: unknown) {
  return write((user) => requestStockScrap(obj(input), user), SHOP);
}
export async function setVehicleLoadAction(orderId: unknown, mt: unknown) {
  return write((user) => setOrderVehicleLoad(toId(orderId, 'order'), mt, user), SHOP);
}
export async function runInspectionTriggersAction() {
  return write((user) => runInspectionTriggers(user.name), SHOP);
}
export async function saveSatyaSettingAction(key: unknown, value: unknown, confirm: unknown) {
  return write((user) => saveSatyaSetting(key, value, confirm === true, user), { roles: ADMIN_ROLES });
}
export async function openStockAction() {
  return read(async () => {
    const role = await currentRole();
    if (role === 'Guest') return null;
    return openStockData();
  });
}
export async function requestAllocationAction(orderId: unknown, reason: unknown) {
  return write((user) => requestAllocation(toId(orderId, 'order'), reason, user), { roles: rolesWith('stock.edit') });
}
export async function addCutPieceAction(input: unknown) {
  return write((user) => addCutPiece(obj(input), user), { roles: rolesWith('stock.edit') });
}
export async function verifyCutPieceAction(id: unknown) {
  return write((user) => verifyCutPiece(toId(id, 'cut piece'), user), { roles: rolesWith('stock.edit') });
}
