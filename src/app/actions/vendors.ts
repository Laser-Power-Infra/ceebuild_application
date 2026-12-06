'use server';

import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan, currentCan, currentRole } from '@/lib/useCanEdit';
import { galvaniserOptions } from '@/modules/vendor/server/galvOptions';
import { dismissMergePair, mergeVendors, undoVendorMerge, vendorMergeOverview, vendorMergePreview } from '@/modules/vendor/server/merge';
import { addAlias, addComplianceDoc, attachComplianceFile, addRateContract, addWorker, getVendor, setWorkerActive, listOrderNotices, listVendors, saveVendor, vendorOptions } from '@/modules/vendor/server/master';
import { checkReceiptAndNotify, setNoticeOutcome } from '@/modules/vendor/server/notices';
import { notifySettingsView, updateNotifySettings } from '@/modules/vendor/server/settings';
import { addApprovedSource, listApprovedSources, setApprovedSourceActive } from '@/modules/vendor/server/approvedSources';

const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

// ---- vendor master (signed in; rates / debit values only with money.view; edits Admin)
export async function listVendorsAction() {
  return read(async () => {
    await assertCan('vendors.view');
    return listVendors(await currentCan('money.view'));
  });
}
export async function getVendorAction(id: unknown) {
  return read(async () => {
    await assertCan('vendors.view');
    return getVendor(toId(id, 'vendor'), await currentCan('money.view'));
  });
}
/** Picker options (PO / GRN / galvanising entries): names, types, status and score only. */
export async function vendorOptionsAction(types?: unknown) {
  return read(async () => {
    await assertCan('vendors.view');
    return vendorOptions(Array.isArray(types) ? types.map(String) : undefined);
  });
}
/** Galvaniser picker (fix 20): galvanisers with a GI master contract (zinc % / rate shown); Admin also "other". */
export async function galvaniserOptionsAction() {
  return read(async () => {
    await assertCan('vendors.view');
    return galvaniserOptions(await currentRole());
  });
}

// ---- vendor clean-up (fix 20): merge candidates, preview, merge / undo, "not the same firm" (Admin)
export async function vendorMergeOverviewAction() {
  return read(async () => {
    await assertCan('vendors.edit');
    return vendorMergeOverview();
  });
}
export async function vendorMergePreviewAction(keepId: unknown, mergedId: unknown) {
  return read(async () => {
    await assertCan('vendors.edit');
    return vendorMergePreview(toId(keepId, 'vendor'), toId(mergedId, 'vendor'));
  });
}
export async function mergeVendorsAction(keepId: unknown, mergedId: unknown, reason: unknown) {
  return write((user) => mergeVendors(toId(keepId, 'vendor'), toId(mergedId, 'vendor'), reason, user), { roles: ADMIN_ROLES });
}
export async function undoVendorMergeAction(mergeId: unknown) {
  return write((user) => undoVendorMerge(toId(mergeId, 'merge'), user), { roles: ADMIN_ROLES });
}
export async function dismissVendorPairAction(aId: unknown, bId: unknown, reason: unknown) {
  return write((user) => dismissMergePair(toId(aId, 'vendor'), toId(bId, 'vendor'), reason, user), { roles: ADMIN_ROLES });
}
export async function saveVendorAction(id: unknown, input: unknown) {
  return write((user) => saveVendor(id === null || id === undefined || id === '' ? null : toId(id, 'vendor'), obj(input), user), { roles: ADMIN_ROLES });
}
export async function addVendorAliasAction(id: unknown, alias: unknown) {
  return write((user) => addAlias(toId(id, 'vendor'), alias, user), { roles: ADMIN_ROLES });
}
export async function addRateContractAction(id: unknown, input: unknown) {
  return write((user) => addRateContract(toId(id, 'vendor'), obj(input), user), { roles: ADMIN_ROLES });
}
// ---- contractor billing master (Puja 01-12-2026): workers, compliance documents (Admin)
export async function addWorkerAction(id: unknown, input: unknown) {
  return write((user) => addWorker(toId(id, 'vendor'), obj(input), user), { roles: ADMIN_ROLES });
}
export async function setWorkerActiveAction(workerId: unknown, active: unknown) {
  return write((user) => setWorkerActive(toId(workerId, 'worker'), active === true, user), { roles: ADMIN_ROLES });
}
export async function addComplianceDocAction(id: unknown, input: unknown) {
  return write((user) => addComplianceDoc(toId(id, 'vendor'), obj(input), user), { roles: ADMIN_ROLES });
}

export async function attachComplianceFileAction(docId: unknown, fileKey: unknown, fileName: unknown) {
  return write((user) => attachComplianceFile(toId(docId, 'document'), fileKey, fileName, user), { roles: ADMIN_ROLES });
}

// ---- notification settings (Admin)
export async function notifySettingsAction() {
  return read(async () => {
    await assertCan('vendors.edit');
    return notifySettingsView();
  });
}
export async function updateNotifySettingsAction(input: unknown) {
  return write((user) => updateNotifySettings(obj(input), user), { roles: ADMIN_ROLES });
}

// ---- discrepancy notices (receipt screen)
export async function listOrderNoticesAction(orderId: unknown) {
  return read(async () => {
    await assertCan('vendors.view');
    return listOrderNotices(toId(orderId, 'order'), await currentCan('money.view'));
  });
}
/** Re-run the 7 checks of a receipt (after a correction); notifies only if not notified before. */
export async function recheckReceiptAction(receiptId: unknown) {
  return write((user) => checkReceiptAndNotify(toId(receiptId, 'receipt'), user.name), { roles: rolesWith('receipt.edit') });
}
/** Outcome: replaced / debit note raised (PDF to vendor + accounts) / accepted – office decision. */
export async function setNoticeOutcomeAction(noticeId: unknown, input: unknown) {
  return write((user) => setNoticeOutcome(toId(noticeId, 'notice'), obj(input), user), { roles: rolesWith('lot.decide') });
}

// ---- approved sources / makes per section (Satya 01-12-2026)
export async function listApprovedSourcesAction(id: unknown) {
  return read(async () => {
    await assertCan('vendors.view');
    return listApprovedSources(toId(id, 'vendor'));
  });
}
export async function addApprovedSourceAction(id: unknown, input: unknown) {
  return write((user) => addApprovedSource(toId(id, 'vendor'), obj(input), user), { roles: ADMIN_ROLES });
}
export async function setApprovedSourceActiveAction(entryId: unknown, active: unknown) {
  return write((user) => setApprovedSourceActive(toId(entryId, 'entry'), active === true, user), { roles: ADMIN_ROLES });
}
