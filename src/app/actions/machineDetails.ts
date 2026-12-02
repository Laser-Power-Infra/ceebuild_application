'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { addBreakdown, closeBreakdown, deleteBreakdown, machineDetails, updateMachineDetails } from '@/modules/production/server/machineDetails';

// Machine master details (Puja 01-12-2026, item 32): manpower / processes / capacity = machines.edit (Admin);
// breakdown log = machines.status (shop floor); deleting a breakdown = machines.edit.
export async function machineDetailsAction() {
  return read(() => machineDetails());
}
export async function updateMachineDetailsAction(id: unknown, input: unknown) {
  return write((user) => updateMachineDetails(toId(id, 'machine'), input, user), { roles: rolesWith('machines.edit') });
}
export async function addBreakdownAction(machineId: unknown, input: unknown) {
  return write((user) => addBreakdown(toId(machineId, 'machine'), input, user), { roles: rolesWith('machines.status') });
}
export async function closeBreakdownAction(id: unknown, input: unknown) {
  return write((user) => closeBreakdown(toId(id, 'breakdown'), input, user), { roles: rolesWith('machines.status') });
}
export async function deleteBreakdownAction(id: unknown) {
  return write((user) => deleteBreakdown(toId(id, 'breakdown'), user), { roles: rolesWith('machines.edit') });
}
