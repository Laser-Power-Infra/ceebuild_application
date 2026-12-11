'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { archiveFile } from '@/lib/s3';
import { cleanListFilters } from '@/lib/planning/entryDetails';
import { listEntries, unmappedEntries } from '@/modules/production/server/entryList';
import { rolesWith } from '@/lib/auth/permissions';
import {
  clearException,
  closePlan,
  dayReport,
  entryLines,
  entryMachines,
  generateCards,
  listExceptions,
  listPlans,
  attachEntryPhoto,
  mapManualEntry,
  saveSplit,
  validateCard,
  machineLines,
  orderMarkStages,
  planOptions,
  printCards,
  releasePlan,
  saveEntry,
  saveOther,
  savePlan,
  setMarkRoute,
  setOperationMachine,
} from '@/modules/production/server/dailyPlan';
import { setOrderPriority } from '@/modules/production/server/priority';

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
/** Day report: a date (string) or { from, to, orderId, machineId }. */
export async function dayReportAction(q: unknown) {
  return read(() => dayReport(q));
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
// Plan from received material (Puja 06-12-2026): preview, cards for the next working day, other orders via Puja.
export async function planFromReceiptsAction(q: unknown) {
  return read(async () => (await import('@/modules/production/server/receiptPlan')).planFromReceipts(q));
}
export async function generateReceiptPlanAction(q: unknown) {
  return write(async (user) => {
    const m = await import('@/modules/production/server/receiptPlan');
    return m.generateReceiptPlan(m.parseParams(q), user);
  }, { roles: [...ADMIN], fallback: 'Could not generate the cards' });
}
export async function askPujaPlanExtraAction(q: unknown) {
  return write(async (user) => (await import('@/modules/production/server/receiptPlan')).askPujaPlanExtra(q, user), { roles: [...ADMIN], fallback: 'Could not raise the approval' });
}
export async function lotsAwaitingDecisionAction() {
  return read(async () => (await import('@/modules/production/server/receiptPlan')).lotsAwaitingDecision());
}
export async function setOperationMachineAction(opId: unknown, machineId: unknown) {
  return write((user) => setOperationMachine(toId(opId, 'operation'), toId(machineId, 'machine'), user), { roles: [...ADMIN] });
}
/** Release; `overrideReason` only when a card is not validated by Satya (Admin override, logged). */
export async function releasePlanAction(planId: unknown, overrideReason?: unknown) {
  return write((user) => releasePlan(toId(planId, 'plan'), user, typeof overrideReason === 'string' ? overrideReason : null), { roles: [...ADMIN], fallback: 'Could not release the plan' });
}
/** Satya (Production role) validates a production card before issue; undo = take it back. */
export async function validateCardAction(cardId: unknown, undo?: unknown, note?: unknown) {
  return write(
    async (user) => {
      const id = toId(cardId, 'card');
      const r = await validateCard(id, user, { undo: undo === true, note: typeof note === 'string' ? note : '' });
      if (undo === true) return r;
      // Rule 237: a met-from-stock plan is released through the normal release path once every gate passes (never overridden).
      const released = await (await import('@/modules/production/server/metFromStock')).releaseAfterValidation(id).catch(() => null);
      // Rule 244: an MC waiting for these cards – production order state re-tried (background).
      (await import('@/modules/orders/server/mcRelease')).retryMcReleaseLater({ cardId: id, why: 'card validated by Satya' });
      return { ...r, released };
    },
    { roles: rolesWith('production.edit'), fallback: 'Could not validate the card' },
  );
}
/** Job allocation per card stage (Puja 07-12-2026): may this login allocate, contractor list, migration applied. */
export async function cardJobContextAction() {
  return write(async (user) => (await import('@/modules/production/server/jobAllocation')).jobAllocationContext(user), { roles: rolesWith('production.view'), fallback: 'Could not load the job allocation' });
}
/** Set / clear "Job to" of one stage (opId) or of every stage of the card (opId empty = all stages). Admin / Satya. */
export async function setCardJobAction(input: unknown) {
  const o = obj(input);
  return write(
    async (user) => (await import('@/modules/production/server/jobAllocation')).setCardJob({ cardId: toId(o.cardId, 'card'), opId: Number(o.opId) > 0 ? Number(o.opId) : null, to: o.to, contractorPartyId: o.contractorPartyId }, user),
    { roles: rolesWith('production.edit'), fallback: 'Could not allocate the job' },
  );
}
export async function closePlanAction(planId: unknown) {
  return write((user) => closePlan(toId(planId, 'plan'), user), { roles: [...ADMIN] });
}
export async function clearExceptionAction(id: unknown, note: unknown) {
  return write((user) => clearException(toId(id, 'flag'), String(note ?? ''), user), { roles: [...ADMIN] });
}

export async function saveEntryAction(input: unknown) {
  return write((user) => saveEntry(obj(input), user), { roles: rolesWith('productionEntry.edit'), fallback: 'Could not save the entry' });
}
/** FormData: `input` (JSON) + optional `photo` (stored in S3 first), or a plain object. */
export async function saveOtherAction(input: unknown) {
  return write(
    async (user) => {
      const { data, photo } = await withPhoto(input);
      const r = await saveOther(data, user, photo);
      // Rule 218 (Puja 10-12-2026): kanta slips attached next to the photo go with the entry.
      const { linkMovement } = await import('@/modules/factory/server/kantaSlips');
      await linkMovement(data.moveKey, 'PRODUCTION_ENTRY', [r.entryId], user).catch(() => 0);
      // Mapped in the backend straight away when there is one confident match (user 04-12-2026).
      const { autoMapManualEntries } = await import('@/modules/production/server/entryList');
      await autoMapManualEntries(user).catch(() => null);
      return r;
    },
    { roles: rolesWith('productionEntry.edit'), fallback: 'Could not save the entry' },
  );
}
/** One cut length over several marks: the confirmed split (pieces per card line) saved together. */
export async function saveSplitAction(input: unknown) {
  return write(
    async (user) => {
      const { data, photo } = await withPhoto(input);
      return saveSplit(data, user, photo);
    },
    { roles: rolesWith('production.edit'), fallback: 'Could not save the split' },
  );
}
/** FormData: `entryId` + `photo` (phone camera) for an entry already saved. */
export async function attachEntryPhotoAction(form: FormData) {
  return write(
    async (user) => {
      const id = toId(form.get('entryId'), 'entry');
      const { photo } = await withPhoto(form, `production/entry-${id}`);
      if (!photo) throw new UserError('Choose a photo.');
      return attachEntryPhoto(id, photo, user);
    },
    { roles: rolesWith('production.edit'), fallback: 'Could not store the photo' },
  );
}
export async function listEntriesAction(filters: unknown) {
  return read(() => listEntries(cleanListFilters(obj(filters), new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10))));
}
export async function unmappedEntriesAction(orderId: unknown) {
  return read(() => unmappedEntries(Number(orderId) > 0 ? Number(orderId) : null));
}
/** Map every manual entry that has one confident match (card line mark + length, else the single BOM line). */
export async function autoMapEntriesAction() {
  return write(async (user) => {
    const { autoMapManualEntries } = await import('@/modules/production/server/entryList');
    return autoMapManualEntries(user);
  }, { roles: rolesWith('production.edit'), fallback: 'Could not auto-map' });
}
/** Admin: delete a trial production entry (typed pcs confirm); stage quantities reversed; logged. */
export async function deleteTrialEntryAction(entryId: unknown, pcs: unknown) {
  return write(async (user) => {
    const { deleteTrialEntry } = await import('@/modules/production/server/entryList');
    return deleteTrialEntry(Number(entryId), pcs, user);
  }, { roles: [...ADMIN], fallback: 'Could not delete the entry' });
}
export async function mapManualEntryAction(input: unknown) {
  return write((user) => mapManualEntry(obj(input), user), { roles: rolesWith('production.edit'), fallback: 'Could not map the entry' });
}

const PHOTO_TYPES = /^image\/(jpeg|png|webp|heic|heif)$/i;
const MAX_PHOTO = 8 * 1024 * 1024;

async function withPhoto(input: unknown, prefix = 'production/entry'): Promise<{ data: Record<string, unknown>; photo: { key: string | null; name: string } | null }> {
  if (!(input instanceof FormData)) return { data: obj(input), photo: null };
  let data: Record<string, unknown> = {};
  try {
    data = obj(JSON.parse(String(input.get('input') ?? '{}')));
  } catch {
    throw new UserError('Invalid entry.');
  }
  const f = input.get('photo');
  if (!f || typeof f !== 'object' || !('arrayBuffer' in f) || (f as File).size <= 0) return { data, photo: null };
  const file = f as File;
  if (!PHOTO_TYPES.test(file.type)) throw new UserError('The photo must be a JPG, PNG or WEBP image.');
  if (file.size > MAX_PHOTO) throw new UserError('The photo is larger than 8 MB.');
  const key = await archiveFile(prefix, file.name || 'photo.jpg', Buffer.from(await file.arrayBuffer()), file.type);
  return { data, photo: { key, name: file.name || 'photo.jpg' } };
}

// M14 gaps: QR / card entry lines, per-mark route edit, order priority, stage-wise progress per mark.
export async function entryLinesAction(q: unknown) {
  const o = obj(q);
  const operations = Array.isArray(o.operations) ? o.operations.map((x) => String(x).toUpperCase()).filter(Boolean).slice(0, 20) : null;
  return read(() => entryLines({ machineId: Number(o.machineId) || null, cardNo: typeof o.cardNo === 'string' ? o.cardNo : null, cardLineId: Number(o.cardLineId) || null, operations }));
}
export async function orderMarkStagesAction(orderId: unknown) {
  return read(() => orderMarkStages(toId(orderId, 'order')));
}
export async function setMarkRouteAction(input: unknown) {
  return write((user) => setMarkRoute(obj(input), user), { roles: rolesWith('production.edit'), fallback: 'Could not save the route' });
}
/** Admin: proposed vendor of a section + order in the Stock missing box (empty = back to the routing rule). */
export async function setProposedVendorAction(orderId: unknown, sectionKey: unknown, vendor: unknown) {
  return write(async (user) => {
    const { setProposedVendor } = await import('@/modules/production/server/stockMissing');
    return setProposedVendor(toId(orderId, 'order'), String(sectionKey ?? ''), vendor, user);
  }, { roles: [...ADMIN], fallback: 'Could not save the vendor' });
}

export async function setOrderPriorityAction(orderId: unknown, priority: unknown, reason: unknown) {
  return write((user) => setOrderPriority(toId(orderId, 'order'), priority, reason, user), { roles: [...ADMIN], fallback: 'Could not set the priority' });
}

// ---------------------------------------------------------------- Map to order (Puja 05-12-2026)
/** Flag dialog data: free pcs, mappings so far, order lines (suggested first; q = order no. / client / state). */
export async function flagMapDataAction(exceptionId: unknown, q: unknown) {
  return read(async () => (await import('@/modules/production/server/flagMapping')).flagMapData(toId(exceptionId, 'flag'), typeof q === 'string' ? q : ''));
}
/** Map a flag's pcs to order lines (split allowed): within Puja's rules booked at once, else waits for Admin. */
export async function mapFlagAction(exceptionId: unknown, parts: unknown) {
  return write(async (user) => (await import('@/modules/production/server/flagMapping')).mapFlag(toId(exceptionId, 'flag'), parts, user), { roles: rolesWith('productionEntry.edit'), fallback: 'Could not map the pieces' });
}
/** Admin: approve / reject a mapping outside the rules. */
export async function decideFlagMappingAction(id: unknown, approve: unknown, note: unknown) {
  return write(async (user) => (await import('@/modules/production/server/flagMapping')).decideAllocation(toId(id, 'mapping'), approve === true, note, user), { roles: [...ADMIN] });
}
/** Cut – free stock and mappings waiting for Admin. */
export async function freeCutStockAction() {
  return read(async () => (await import('@/modules/production/server/flagMapping')).freeCutStock());
}
