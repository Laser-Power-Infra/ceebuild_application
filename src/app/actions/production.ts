'use server';

import { read, write, cleanQuery, toId, UserError } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { machineFieldsFor, rolesWith } from '@/lib/auth/permissions';
import { isPlanBasis } from '@/modules/production/columns';
import { createMachine, deleteMachine, listMachines, updateMachine } from '@/modules/production/server/machines';
import { listRouting, orderProgress, resetRouting, saveRoutings } from '@/modules/production/server/routing';
import { orderMachinePlan, shopMachinePlan } from '@/modules/production/server/plan';
import { addEntry, deleteEntry, entryOptions, listEntries, listEntriesFacet, searchOrders } from '@/modules/production/server/entries';
import {
  bookJobLine,
  closeCard,
  generateProductionPlan,
  jobCardPrint,
  markStockShort,
  orderProductionPlan,
  releaseLineHold,
  scheduleJob,
  setMarkOperations,
  startOptions,
  startProduction,
} from '@/modules/production/server/jobs';
import type { FeatureInput } from '@/modules/production/jobTypes';
import { autoEntryOptions, previewAutoEntry, saveAutoEntry } from '@/modules/production/server/autoEntry';

const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
const orderOf = (v: unknown) => (v === undefined || v === null || v === '' ? null : toId(v, 'order'));

// Machines (list public; master changes Admin-only, Production may change status / availability only)
export async function listMachinesAction() {
  return read(() => listMachines());
}
export async function createMachineAction(input: unknown) {
  return write((user) => createMachine(obj(input), user), { roles: ADMIN_ROLES });
}
export async function updateMachineAction(id: unknown, input: unknown) {
  return write(
    (user) => {
      const fields = machineFieldsFor(user.role);
      const i = obj(input);
      const data = fields === 'all' ? i : Object.fromEntries(Object.entries(i).filter(([k]) => fields.includes(k)));
      if (fields !== 'all' && Object.keys(data).length < Object.keys(i).length) {
        throw new UserError('You can change only the machine status / availability (rates and the master stay with Admin).');
      }
      return updateMachine(toId(id, 'machine'), data, user);
    },
    { roles: rolesWith('machines.status') },
  );
}
export async function deleteMachineAction(id: unknown) {
  return write((user) => deleteMachine(toId(id, 'machine'), user), { roles: ADMIN_ROLES });
}

// Routing per order (editors)
export async function listRoutingAction(orderId: unknown) {
  return read(() => listRouting(toId(orderId, 'order')));
}
export async function saveRoutingsAction(orderId: unknown, rows: unknown) {
  return write((user) => saveRoutings(toId(orderId, 'order'), rows, user), { roles: rolesWith('production.edit') });
}
export async function resetRoutingAction(orderId: unknown, markNo: unknown) {
  return write((user) => resetRouting(toId(orderId, 'order'), markNo, user), { roles: rolesWith('production.edit') });
}
export async function orderProgressAction(orderId: unknown) {
  return read(() => orderProgress(toId(orderId, 'order')));
}

// Machine plan
export async function orderMachinePlanAction(orderId: unknown, basis: unknown) {
  return read(async () => {
    if (!isPlanBasis(basis)) throw new UserError('Unknown plan basis.');
    return orderMachinePlan(toId(orderId, 'order'), basis);
  });
}
export async function shopMachinePlanAction() {
  return read(() => shopMachinePlan());
}

// Daily production entries
export async function listEntriesAction(query: unknown) {
  const q = cleanQuery(query);
  return read(() => listEntries(orderOf(q.extra?.orderId), q));
}
export async function listEntriesFacetAction(key: unknown, query: unknown) {
  const q = cleanQuery(query);
  return read(() => listEntriesFacet(orderOf(q.extra?.orderId), String(key), q));
}
export async function entryOptionsAction(orderId: unknown) {
  return read(() => entryOptions(toId(orderId, 'order')));
}
export async function searchProductionOrdersAction(q: unknown) {
  return read(() => searchOrders(String(q ?? '')));
}
export async function addEntryAction(orderId: unknown, input: unknown) {
  return write((user) => addEntry(toId(orderId, 'order'), obj(input), user), { roles: rolesWith('productionEntry.edit') });
}
export async function deleteEntryAction(id: unknown) {
  return write((user) => deleteEntry(toId(id, 'entry'), user), { roles: ADMIN_ROLES });
}

// Shop-floor entry: machine + section + cut length + pieces, auto-mapped to the planned marks.
export async function autoEntryOptionsAction(orderId: unknown) {
  return read(() => autoEntryOptions(orderOf(orderId)));
}
export async function previewAutoEntryAction(input: unknown) {
  return read(() => previewAutoEntry(obj(input)));
}
export async function saveAutoEntryAction(input: unknown) {
  return write((user) => saveAutoEntry(obj(input), user), { roles: rolesWith('productionEntry.edit'), fallback: 'Could not save the production entry' });
}

// ---- Stock-based production plan (Puja 28-11-2026)

export async function orderProductionPlanAction(orderId: unknown) {
  return read(() => orderProductionPlan(toId(orderId, 'order')));
}
/** Stock first (Puja 10-12-2026): per mark – pieces from stock (allocation, source row, approved by / on) and the plan left to cut. */
export async function orderStockCoverAction(orderId: unknown) {
  return read(async () => {
    const id = toId(orderId, 'order');
    const { orderStockCover } = await import('@/modules/production/server/stockPlanReduce');
    return (await orderStockCover([id])).get(id) ?? { orderId: id, marks: [], excess: [] };
  });
}
/** Reserve new material to uncovered BOM items (existing reservations stay). */
export async function generateProductionPlanAction(orderId: unknown) {
  return write((user) => generateProductionPlan(toId(orderId, 'order'), user, 'INCREMENTAL'), { roles: rolesWith('production.edit'), fallback: 'Could not make the production plan' });
}
/** Re-plan of reserved bars: Admin only (Puja 28-11). Jobs with cards / bookings stay. */
export async function replanProductionAction(orderId: unknown) {
  return write((user) => generateProductionPlan(toId(orderId, 'order'), user, 'REPLAN'), { roles: ADMIN_ROLES, fallback: 'Re-plan failed' });
}
export async function startOptionsAction() {
  return read(() => startOptions());
}
export async function startProductionAction(input: unknown) {
  return write((user) => startProduction(obj(input), user), { roles: rolesWith('production.edit') });
}
export async function closeCardAction(cardId: unknown, note: unknown) {
  return write((user) => closeCard(toId(cardId, 'job card'), String(note ?? ''), user), { roles: rolesWith('production.edit') });
}
export async function markStockShortAction(jobId: unknown, found: unknown) {
  return write((user) => markStockShort(toId(jobId, 'job'), found, user), { roles: rolesWith('stock.edit') });
}
export async function jobCardPrintAction(cardId: unknown) {
  return read(() => jobCardPrint(toId(cardId, 'job card')));
}
export async function bookJobLineAction(lineId: unknown, input: unknown) {
  return write((user) => bookJobLine(toId(lineId, 'job line'), obj(input), user), { roles: rolesWith('production.edit') });
}
export async function scheduleJobAction(jobId: unknown, input: unknown) {
  return write((user) => scheduleJob(toId(jobId, 'job'), obj(input), user), { roles: rolesWith('production.edit') });
}
export async function setMarkOperationsAction(orderId: unknown, drawingId: unknown, drawingMark: unknown, features: unknown) {
  return write((user) => setMarkOperations(toId(orderId, 'order'), toId(drawingId, 'drawing'), String(drawingMark ?? ''), (Array.isArray(features) ? features : []) as FeatureInput[], user), { roles: rolesWith('production.edit') });
}
export async function releaseLineHoldAction(lineId: unknown, remark: unknown) {
  return write((user) => releaseLineHold(toId(lineId, 'job line'), String(remark ?? ''), user), { roles: ADMIN_ROLES });
}

// In-house / contractor labour on production entries (user 05-12-2026): active fabrication contractors for the picker.
export async function labourOptionsAction() {
  const { fabContractors } = await import('@/modules/production/server/labour');
  return read(() => fabContractors());
}
