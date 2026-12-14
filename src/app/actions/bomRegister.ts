'use server';

import { read, toId, write } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { assertCan, currentRole } from '@/lib/useCanEdit';
import { previewPushLive, saveRegisterSettings, syncBomRegisterNow, testRegisterConnection } from '@/modules/bomRegister/server/sync';
import { applyRegisterValue, registerDrawingsView, registerOrderView } from '@/modules/bomRegister/server/view';

// Rule 251 (Puja 14-12-2026): BOM Register (Google Sheet) – app fills its own columns, validation columns read back. Viewing = anyone who can open the order;
// Settings / Test connection / Sync now / Preview push / Apply approved value = Admin only.

export async function registerOrderViewAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return registerOrderView(toId(orderId, 'order'), await currentRole());
  });
}

export async function registerDrawingsAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return registerDrawingsView(toId(orderId, 'order'));
  });
}

export async function applyRegisterValueAction(orderId: unknown, registerRowId: unknown) {
  return write((u) => applyRegisterValue(toId(orderId, 'order'), toId(registerRowId, 'register row'), u), { roles: ADMIN_ROLES, fallback: 'Could not apply the approved value' });
}

export async function testRegisterConnectionAction() {
  return write(() => testRegisterConnection(), { roles: ADMIN_ROLES, fallback: 'Test connection failed' });
}

export async function syncBomRegisterAction() {
  return write((u) => syncBomRegisterNow(u), { roles: ADMIN_ROLES, fallback: 'BOM Register sync failed' });
}

export async function saveRegisterSettingsAction(sheet: unknown, tab: unknown, pushSheet: unknown) {
  return write((u) => saveRegisterSettings(String(sheet ?? ''), String(tab ?? ''), String(pushSheet ?? ''), u), { roles: ADMIN_ROLES, fallback: 'Could not save' });
}

/** Preview push on the LIVE register (Admin): what the app would write there – nothing written. */
export async function previewPushLiveAction() {
  return write(() => previewPushLive(), { roles: ADMIN_ROLES, fallback: 'Preview failed' });
}
