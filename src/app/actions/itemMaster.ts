'use server';

import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import {
  addBomItem,
  checkBomItem,
  deleteBomItem,
  deleteUtilityRule,
  moveOrderRevision,
  reviseBomItem,
  saveUtilityRule,
  setPartyGroup,
  updateItemSetting,
} from '@/modules/itemMaster/server/items';
import { chooseEnquiryOption } from '@/modules/itemMaster/server/enquiryOptions';
import { moveEnquiryFolder, requestEnquiryFolder, setEnquiryPlace } from '@/modules/enquiry/server/meta';

// Item / BOM master + enquiry options + enquiries page (Puja's enquiries/admin mail 01-12-2026 §1, §6).

const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export async function checkBomItemAction(itemBomId: unknown, input: unknown) {
  return read(() => checkBomItem(toId(itemBomId, 'BOM'), obj(input)));
}
export async function addBomItemAction(itemBomId: unknown, input: unknown) {
  return write((user) => addBomItem(toId(itemBomId, 'BOM'), obj(input), user));
}
export async function reviseBomItemAction(id: unknown, input: unknown) {
  return write((user) => reviseBomItem(toId(id, 'item'), obj(input), user), { roles: ADMIN_ROLES });
}
export async function moveOrderRevisionAction(id: unknown, orderId: unknown, revId: unknown) {
  return write((user) => moveOrderRevision(toId(id, 'item'), toId(orderId, 'order'), toId(revId, 'revision'), user), { roles: ADMIN_ROLES });
}
export async function deleteBomItemAction(id: unknown, reason: unknown) {
  return write((user) => deleteBomItem(toId(id, 'item'), String(reason ?? ''), user), { roles: ADMIN_ROLES });
}
export async function saveUtilityRuleAction(id: unknown, input: unknown) {
  return write((user) => saveUtilityRule(id ? toId(id, 'rule') : null, obj(input), user), { roles: ADMIN_ROLES });
}
export async function deleteUtilityRuleAction(id: unknown) {
  return write((user) => deleteUtilityRule(toId(id, 'rule'), user), { roles: ADMIN_ROLES });
}
export async function updateItemSettingAction(field: unknown, value: unknown) {
  return write((user) => updateItemSetting(String(field ?? ''), String(value ?? ''), user), { roles: ADMIN_ROLES });
}
export async function setPartyGroupAction(partyId: unknown, group: unknown) {
  return write((user) => setPartyGroup(toId(partyId, 'party'), String(group ?? ''), user), { roles: ADMIN_ROLES });
}
export async function chooseEnquiryOptionAction(intakeId: unknown, itemId: unknown, choice: unknown, drawingId: unknown, note: unknown) {
  return write((user) => chooseEnquiryOption(toId(intakeId, 'enquiry'), toId(itemId, 'item'), String(choice ?? ''), drawingId ? toId(drawingId, 'drawing') : null, String(note ?? ''), user));
}
export async function setEnquiryPlaceAction(intakeId: unknown, input: unknown) {
  return write((user) => setEnquiryPlace(toId(intakeId, 'enquiry'), obj(input), user));
}
export async function requestEnquiryFolderAction(intakeId: unknown) {
  return write((user) => requestEnquiryFolder(toId(intakeId, 'enquiry'), user));
}
export async function moveEnquiryFolderAction(intakeId: unknown) {
  return write(() => moveEnquiryFolder(toId(intakeId, 'enquiry')));
}
