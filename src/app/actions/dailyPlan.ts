'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import {
  clearException,
  closePlan,
  dayReport,
  entryMachines,
  generateCards,
  listExceptions,
  listPlans,
  machineLines,
  planOptions,
  printCards,
  releasePlan,
  saveEntry,
  saveOther,
  savePlan,
  setOperationMachine,
} from '@/modules/production/server/dailyPlan';

// Daily Plan -> production card -> entry (Puja build guide 01-12-2026).
// Plan / cards / release / flags: Admin (Puja). Entry: production.edit (Satya and the operators).
// Viewing (cards, machine plan, reports): production.view.

const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
const ADMIN = ['Admin'] as const;

export async function planOptionsAction() {
  return read(() => planOptions());
}
export async function listPlansAction(date: unknown) {
  return read(() => listPlans(date));
}
export async function printCardsAction(q: unknown) {
  const o = obj(q);
  return read(() => printCards({ cardId: Number(o.cardId) || null, planId: Number(o.planId) || null }));
}
export async function dayReportAction(date: unknown) {
  return read(() => dayReport(date));
}
export async function listExceptionsAction(all: unknown) {
  return read(() => listExceptions(all === true));
}
export async function entryMachinesAction() {
  return read(() => entryMachines());
}
export async function machineLinesAction(machineId: unknown, cardNo: unknown) {
  return read(() => machineLines(toId(machineId, 'machine'), typeof cardNo === 'string' && cardNo.trim() ? cardNo : null));
}

export async function savePlanAction(input: unknown) {
  return write((user) => savePlan(obj(input), user), { roles: [...ADMIN], fallback: 'Could not save the plan' });
}
export async function generateCardsAction(planId: unknown) {
  return write((user) => generateCards(toId(planId, 'plan'), user), { roles: [...ADMIN], fallback: 'Could not generate the cards' });
}
export async function setOperationMachineAction(opId: unknown, machineId: unknown) {
  return write((user) => setOperationMachine(toId(opId, 'operation'), toId(machineId, 'machine'), user), { roles: [...ADMIN] });
}
export async function releasePlanAction(planId: unknown) {
  return write((user) => releasePlan(toId(planId, 'plan'), user), { roles: [...ADMIN], fallback: 'Could not release the plan' });
}
export async function closePlanAction(planId: unknown) {
  return write((user) => closePlan(toId(planId, 'plan'), user), { roles: [...ADMIN] });
}
export async function clearExceptionAction(id: unknown, note: unknown) {
  return write((user) => clearException(toId(id, 'flag'), String(note ?? ''), user), { roles: [...ADMIN] });
}

export async function saveEntryAction(input: unknown) {
  return write((user) => saveEntry(obj(input), user), { roles: rolesWith('production.edit'), fallback: 'Could not save the entry' });
}
export async function saveOtherAction(input: unknown) {
  return write((user) => saveOther(obj(input), user), { roles: rolesWith('production.edit'), fallback: 'Could not save the entry' });
}
