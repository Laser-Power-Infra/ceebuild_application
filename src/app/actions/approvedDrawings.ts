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
export async function overrideCardDrawingAction(cardId: unknown, reason: unknown) {
  return write((user) => overrideCardDrawing(toId(cardId, 'card'), reason, user), { roles: ['Admin'], fallback: 'Could not save the override' });
}
