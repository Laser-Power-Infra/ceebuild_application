'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { createPackingList, deletePackingList, listPackingLists, packingListPdf, packingOrders, packingSources, updatePackingList } from '@/modules/packing/server';

const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

// Packing / weight lists (Puja 28-11-2026): Production can prepare them.
export async function listPackingListsAction(orderId?: unknown) {
  return read(() => listPackingLists({ orderId: orderId ? toId(orderId, 'order') : undefined }));
}
export async function packingOrdersAction() {
  return read(() => packingOrders());
}
export async function packingSourcesAction(orderId: unknown) {
  return read(() => packingSources(toId(orderId, 'order')));
}
export async function createPackingListAction(input: unknown) {
  return write((user) => createPackingList(obj(input), user), { roles: rolesWith('packing.edit') });
}
export async function updatePackingListAction(id: unknown, input: unknown) {
  return write((user) => updatePackingList(toId(id, 'packing list'), obj(input), user), { roles: rolesWith('packing.edit') });
}
export async function deletePackingListAction(id: unknown) {
  return write((user) => deletePackingList(toId(id, 'packing list'), user), { roles: rolesWith('packing.edit') });
}
export async function packingListPdfAction(id: unknown) {
  return read(() => packingListPdf(toId(id, 'packing list')), 'Could not make the PDF');
}
