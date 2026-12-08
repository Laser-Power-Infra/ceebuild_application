'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { boardOrders, markBoard, overrideCardDrawing, recordFirstOff, setNeedsForming } from '@/modules/drawingmap/server/approvedRefs';

// Approved drawing on every part drawing / production card + first-off sample gate (Puja 01-12-2026, message 7).

export async function boardOrdersAction() {
  return read(() => boardOrders());
}
export async function markBoardAction(orderId: unknown) {
  return read(() => markBoard(toId(orderId, 'order')));
}
export async function setNeedsFormingAction(orderId: unknown, markNo: unknown, on: unknown) {
  return write((user) => setNeedsForming(toId(orderId, 'order'), String(markNo ?? ''), on === true, user), { roles: rolesWith('production.edit'), fallback: 'Could not change the forming flag' });
}
export async function recordFirstOffAction(orderId: unknown, markNo: unknown, blankMm: unknown, remarks: unknown) {
  return write((user) => recordFirstOff(toId(orderId, 'order'), String(markNo ?? ''), blankMm, remarks, user), { roles: rolesWith('production.edit'), fallback: 'Could not save the first-off sample' });
}
/** "Find sheets in PO documents" (Puja 07-12-2026): file-name rule + one cached AI title-block reading per PO drawing. */
export async function findSheetsInPoDocsAction(orderId: unknown) {
  return write(async (user) => (await import('@/modules/drawingmap/server/titleLink')).findSheetsInPoDocs(toId(orderId, 'order'), user), { roles: rolesWith('production.edit'), fallback: 'Could not look for the sheets in the PO documents' });
}
export async function overrideCardDrawingAction(cardId: unknown, reason: unknown) {
  return write((user) => overrideCardDrawing(toId(cardId, 'card'), reason, user), { roles: ['Admin'], fallback: 'Could not save the override' });
}
/** T2 (Puja 08-12-2026): features from the approved sheets of the order (one cached AI read per sheet). */
export async function captureSheetFeaturesAction(orderId: unknown) {
  return write(async (user) => (await import('@/modules/fabdrawings/server/sheetFeatures')).captureSheetFeatures(toId(orderId, 'order'), user), { roles: rolesWith('production.edit'), fallback: 'Could not read the features from the sheets' });
}
