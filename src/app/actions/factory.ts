'use server';

import { isAdminRole } from '@/lib/auth/session';
import { read, write, toId, UserError } from '@/lib/actionResult';
import { archiveFile } from '@/lib/s3';
import { rolesWith } from '@/lib/auth/permissions';
import { decideApprovalRequest } from '@/modules/approvalRequests/server';
import { getFactorySettings, listIdleReasons, saveIdleReason, updateFactorySettings } from '@/modules/factory/server/settings';
import { deleteHourlyEntry, hourlyGrid, listHourlyAlerts, listTools, missedHourlyEntries, replaceTool, runHourlyCheck, saveHourlyEntry, saveTool } from '@/modules/factory/server/hourly';
import { deleteCapacityBand, listCapacityBands, proposeCapacityBand } from '@/modules/factory/server/capacity';
import { deleteDimensionCheck, dimensionFormOptions, listDimensionChecks, previewSample, saveDimensionCheck } from '@/modules/factory/server/dimension';
import { calibratedInstrumentList, listInstrumentTypes, listLabChecklist, listLabInstruments, listLotTestManual, saveLabChecklistItem, saveLabInstrument, saveLabInstrumentsBulk, saveLotTestManual } from '@/modules/factory/server/lab';
import { listInstrumentNeeds, markInstrumentNeed, saveInstrumentNeedSpec } from '@/modules/factory/server/instrumentNeeds';
import { assignTicket, closeTicket, generateJobCard, getJobCard, listPmTemplates, listTickets, maintenanceEfficiency, raiseTicket, saveJobLinePhoto, savePmTemplate, updateJobLine } from '@/modules/factory/server/maintenance';

// Factory floor (spec 7B, 02-12-2026). Shop-floor writes are open to Production; settings / manual text = Admin.
const shop = { roles: rolesWith('production.edit') };
const qa = { roles: rolesWith('qa.edit') };
const mstatus = { roles: rolesWith('machines.status') };
const admin = { roles: rolesWith('settings.edit') };

// ---- settings
export async function factorySettingsAction() {
  return read(() => getFactorySettings(true));
}
export async function updateFactorySettingsAction(input: unknown) {
  return write((u) => updateFactorySettings(input, u), admin);
}
export async function idleReasonsAction() {
  return read(() => listIdleReasons(true));
}
export async function saveIdleReasonAction(input: unknown) {
  return write((u) => saveIdleReason(input, u), admin);
}

// ---- hourly entry
export async function hourlyGridAction(date?: string) {
  return read(() => hourlyGrid(date));
}
export async function saveHourlyEntryAction(input: unknown) {
  return write((u) => saveHourlyEntry(input, u), shop);
}
export async function deleteHourlyEntryAction(id: unknown) {
  return write((u) => deleteHourlyEntry(toId(id, 'entry'), u), shop);
}
/** Preview of the hourly WhatsApp text for the latest due slot (no send, no log). */
export async function hourlyCheckPreviewAction() {
  return read(() => runHourlyCheck({ dryRun: true }));
}
export async function hourlyAlertsAction() {
  return read(() => listHourlyAlerts());
}
export async function missedHourlyEntriesAction(from: string, to: string) {
  return read(() => missedHourlyEntries(from, to));
}

// ---- tools
export async function toolsAction() {
  return read(() => listTools());
}
export async function saveToolAction(input: unknown) {
  return write((u) => saveTool(input, u), mstatus);
}
export async function replaceToolAction(id: unknown, input: unknown) {
  return write((u) => replaceTool(toId(id, 'tool'), input, u), mstatus);
}

// ---- capacity bands (Satya proposes, Puja approves)
export async function capacityBandsAction() {
  return read(() => listCapacityBands());
}
export async function proposeCapacityBandAction(input: unknown) {
  return write(async (u) => {
    const r = await proposeCapacityBand(input, u);
    // Puja (Admin) is the approver: her own proposal is approved at once, still through the request.
    if (isAdminRole(u.role)) await decideApprovalRequest(r.requestId, true, 'Entered by Admin', u);
    return r;
  }, shop);
}
export async function deleteCapacityBandAction(id: unknown) {
  return write((u) => deleteCapacityBand(toId(id, 'band'), u), { roles: rolesWith('machines.edit') });
}

// ---- dimension checks
export async function dimensionChecksAction(filter?: { from?: string; to?: string; orderId?: number }) {
  return read(() => listDimensionChecks(filter ?? {}));
}
export async function dimensionFormOptionsAction() {
  return read(() => dimensionFormOptions());
}
export async function previewSampleAction(input: unknown) {
  return read(() => previewSample(input));
}
export async function saveDimensionCheckAction(input: unknown) {
  return write((u) => saveDimensionCheck(input, u), qa);
}
export async function deleteDimensionCheckAction(id: unknown, reason: unknown) {
  return write((u) => deleteDimensionCheck(toId(id, 'check'), reason, u), qa);
}

// ---- lab & instruments
export async function labInstrumentsAction() {
  return read(() => listLabInstruments());
}
export async function instrumentTypesAction() {
  return read(() => listInstrumentTypes());
}
export async function saveLabInstrumentAction(input: unknown) {
  return write((u) => saveLabInstrument(input, u), qa);
}
export async function saveLabInstrumentsBulkAction(input: unknown) {
  return write((u) => saveLabInstrumentsBulk(input, u), qa);
}
// Required instruments (Fix 22): Satya / QC mark them; Admin edits the required spec; Puja approves spec mismatches.
export async function instrumentNeedsAction() {
  return read(() => listInstrumentNeeds());
}
export async function markInstrumentNeedAction(input: unknown) {
  return write((u) => markInstrumentNeed(input, u), qa);
}
export async function saveInstrumentNeedSpecAction(input: unknown) {
  return write((u) => saveInstrumentNeedSpec(input, u), admin);
}
export async function calibratedInstrumentsAction(onDate?: string) {
  return read(() => calibratedInstrumentList(onDate));
}
export async function labChecklistAction() {
  return read(() => listLabChecklist());
}
export async function saveLabChecklistItemAction(input: unknown) {
  return write((u) => saveLabChecklistItem(input, u), qa);
}
export async function lotTestManualAction(all?: boolean) {
  return read(() => listLotTestManual(!!all));
}
export async function saveLotTestManualAction(input: unknown) {
  return write((u) => saveLotTestManual(input, u), admin);
}

// ---- maintenance
export async function pmTemplatesAction() {
  return read(() => listPmTemplates());
}
export async function savePmTemplateAction(input: unknown) {
  return write((u) => savePmTemplate(input, u), mstatus);
}
export async function jobCardAction(date?: string) {
  return read(() => getJobCard(date));
}
export async function generateJobCardAction(input: unknown) {
  return write((u) => generateJobCard(input, u), mstatus);
}
export async function updateJobLineAction(id: unknown, input: unknown) {
  return write((u) => updateJobLine(toId(id, 'line'), input, u), mstatus);
}
/** Template FAC-04: photo of a job card line. FormData `id` + `photo` (JPG / PNG / WEBP, max 8 MB). */
export async function jobLinePhotoAction(form: FormData) {
  return write(async (u) => {
    const id = toId(form.get('id'), 'line');
    const f = form.get('photo');
    if (!f || typeof f !== 'object' || !('arrayBuffer' in f) || (f as File).size === 0) throw new UserError('Choose the photo.');
    const file = f as File;
    if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type)) throw new UserError('The photo must be a JPG, PNG or WEBP image.');
    if (file.size > 8 * 1024 * 1024) throw new UserError('The photo is larger than 8 MB.');
    const key = await archiveFile(`factory/maintenance/line-${id}`, file.name || 'photo.jpg', Buffer.from(await file.arrayBuffer()), file.type);
    if (!key) throw new UserError('File storage is not configured on the server.');
    return saveJobLinePhoto(id, { key, name: file.name || 'photo.jpg' }, u);
  }, mstatus);
}
export async function maintenanceEfficiencyAction(from: string, to: string) {
  return read(() => maintenanceEfficiency(from, to));
}
export async function ticketsAction(status?: 'OPEN' | 'ALL') {
  return read(() => listTickets(status ?? 'OPEN'));
}
export async function raiseTicketAction(input: unknown) {
  return write((u) => raiseTicket(input, u), mstatus);
}
export async function assignTicketAction(id: unknown, input: unknown) {
  return write((u) => assignTicket(toId(id, 'ticket'), input, u), mstatus);
}
export async function closeTicketAction(id: unknown, input: unknown) {
  return write((u) => closeTicket(toId(id, 'ticket'), input, u), mstatus);
}
