'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { ADMIN_ROLES, EDITOR_ROLES, getSessionUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan } from '@/lib/useCanEdit';
import { listSettings, setSetting } from '@/modules/admin/server/settings';
import { addTask, closeTask, deactivateDuplicateUser, linkExemptPerson, listTasks, listUsers, reactivateUser, recordExit, resetTwoStep, setTwoStepRequired, setUserExempt, setUserRole } from '@/modules/admin/server/users';
import { confirmTwoStep, disableTwoStep, myTwoStep, startTwoStep } from '@/modules/admin/server/twoStep';
import { deleteDigitalAsset, exportDigitalAssets, listDigitalAssets, listIntegrations, revealPassword, saveDigitalAsset, saveIntegration } from '@/modules/admin/server/vault';
import { approvePersonChanges, decideVendor, deletePerson, getCompany, listPeople, listVendorApprovals, saveCompany, savePerson, savePersonPhoto } from '@/modules/admin/server/masters';
import { usageReport } from '@/modules/admin/server/usage';
import {
  addAssetCost,
  addVerification,
  assetRegister,
  capexView,
  commissionCapex,
  decideCapex,
  decideDisposal,
  requestDisposal,
  saveAsset,
  saveCapexBudget,
  saveCapexProposal,
} from '@/modules/admin/server/assets';

// Admin panel (spec 7C / 7D, 02-12-2026). Reads check the capability; writes go through write() with roles.

const day = (v: unknown, fallback: string) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : fallback);
const signedIn = async () => {
  const u = await getSessionUser();
  if (!u) throw new UserError('Please sign in.');
  return u;
};

// ---- settings
export async function adminSettingsAction() {
  return read(async () => {
    await assertCan('users.manage');
    return listSettings();
  });
}
export async function setAdminSettingAction(key: unknown, value: unknown) {
  return write((u) => setSetting(String(key ?? ''), value, u), { roles: ADMIN_ROLES });
}

// ---- users / roles / exempt / exit / tasks
export async function adminUsersAction() {
  return read(async () => {
    await assertCan('users.manage');
    return listUsers();
  });
}
export async function setUserRoleAction(id: unknown, role: unknown) {
  return write((u) => setUserRole(toId(id, 'user'), role, u), { roles: ADMIN_ROLES });
}
export async function setUserExemptAction(id: unknown, on: unknown) {
  return write((u) => setUserExempt(toId(id, 'user'), on === true, u), { roles: ADMIN_ROLES });
}
export async function linkExemptPersonAction(exemptId: unknown, userId: unknown) {
  return write((u) => linkExemptPerson(toId(exemptId), Number(userId) || null, u), { roles: ADMIN_ROLES });
}
export async function setTwoStepRequiredAction(id: unknown, on: unknown) {
  return write((u) => setTwoStepRequired(toId(id, 'user'), on === true, u), { roles: ADMIN_ROLES });
}
export async function resetTwoStepAction(id: unknown) {
  return write((u) => resetTwoStep(toId(id, 'user'), u), { roles: ADMIN_ROLES });
}
export async function reactivateUserAction(id: unknown) {
  return write((u) => reactivateUser(toId(id, 'user'), u), { roles: ADMIN_ROLES });
}
/** Fix 29: deactivate a duplicate / demo login (never deleted; Reactivate undoes it). */
export async function deactivateDuplicateUserAction(id: unknown, reason: unknown) {
  return write((u) => deactivateDuplicateUser(toId(id, 'user'), reason, u), { roles: ADMIN_ROLES });
}
export async function recordExitAction(input: { userId?: unknown; personId?: unknown; date?: unknown; reason?: unknown }) {
  return write((u) => recordExit({ userId: Number(input?.userId) || null, personId: Number(input?.personId) || null, date: input?.date, reason: input?.reason }, u), { roles: ADMIN_ROLES });
}
export async function tasksAction(all: unknown) {
  return read(async () => {
    await assertCan('usage.view');
    return listTasks(all === true ? 'ALL' : 'OPEN');
  });
}
export async function addTaskAction(input: { title?: unknown; details?: unknown; userId?: unknown; dueDate?: unknown }) {
  return write((u) => addTask(input ?? {}, u), { roles: ADMIN_ROLES });
}
export async function closeTaskAction(id: unknown, cancel: unknown) {
  return write((u) => closeTask(toId(id, 'task'), u, cancel === true), { roles: EDITOR_ROLES.concat('Production') });
}

// ---- my 2-step
export async function myTwoStepAction() {
  return read(async () => myTwoStep(await signedIn()));
}
export async function startTwoStepAction() {
  return write((u) => startTwoStep(u), { roles: ['Admin', 'User', 'Viewer', 'Production'] });
}
export async function confirmTwoStepAction(code: unknown) {
  return write((u) => confirmTwoStep(u, code), { roles: ['Admin', 'User', 'Viewer', 'Production'] });
}
export async function disableTwoStepAction(code: unknown) {
  return write((u) => disableTwoStep(u, code), { roles: ['Admin', 'User', 'Viewer', 'Production'] });
}

// ---- digital assets & access (vault owner only, checked inside) and integrations
export async function digitalAssetsAction() {
  return write((u) => listDigitalAssets(u), { roles: ADMIN_ROLES, fallback: 'Failed to load' });
}
export async function saveDigitalAssetAction(input: unknown) {
  return write((u) => saveDigitalAsset(input, u), { roles: ADMIN_ROLES });
}
export async function deleteDigitalAssetAction(id: unknown) {
  return write((u) => deleteDigitalAsset(toId(id), u), { roles: ADMIN_ROLES });
}
export async function revealPasswordAction(id: unknown) {
  return write((u) => revealPassword(toId(id), u), { roles: ADMIN_ROLES, fallback: 'Could not reveal' });
}
export async function exportDigitalAssetsAction() {
  return write((u) => exportDigitalAssets(u), { roles: ADMIN_ROLES });
}
export async function integrationsAction() {
  return read(async () => {
    await assertCan('users.manage');
    return listIntegrations();
  });
}
export async function saveIntegrationAction(input: unknown) {
  return write((u) => saveIntegration(input, u), { roles: ADMIN_ROLES });
}

// ---- company / people / vendor approval
export async function companyAction() {
  return read(async () => {
    await assertCan('admin.view');
    return getCompany();
  });
}
export async function saveCompanyAction(input: unknown) {
  return write((u) => saveCompany(input, u), { roles: ADMIN_ROLES });
}
export async function peopleAction() {
  return read(async () => {
    await assertCan('people.view');
    return listPeople();
  });
}
export async function savePersonAction(input: unknown) {
  return write((u) => savePerson(input, u), { roles: rolesWith('people.maintain') });
}
export async function approvePersonAction(id: unknown, approve: unknown) {
  return write((u) => approvePersonChanges(toId(id), approve === true, u), { roles: rolesWith('people.edit') });
}
export async function personPhotoAction(f: FormData) {
  return write(
    async (u) => {
      const file = f.get('file');
      if (!(file instanceof File)) throw new UserError('Choose the photo.');
      return savePersonPhoto(toId(f.get('id')), file, u);
    },
    { roles: rolesWith('people.maintain') },
  );
}
export async function deletePersonAction(id: unknown) {
  return write((u) => deletePerson(toId(id), u), { roles: rolesWith('people.edit') });
}
export async function vendorApprovalsAction() {
  return read(async () => {
    await assertCan('vendors.view');
    return listVendorApprovals();
  });
}
export async function decideVendorAction(partyId: unknown, input: unknown) {
  return write((u) => decideVendor(toId(partyId, 'vendor'), input, u), { roles: rolesWith('vendors.edit') });
}

// ---- usage report
export async function usageReportAction(from: unknown, to: unknown) {
  return read(async () => {
    await assertCan('usage.view');
    const t = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const f = day(from, t);
    const e = day(to, t);
    if (f > e) throw new UserError('From is after To.');
    return usageReport(f, e);
  });
}

// ---- assets / capex
export async function assetRegisterAction() {
  return read(async () => {
    await assertCan('assets.view');
    return assetRegister();
  });
}
export async function saveAssetAction(input: unknown) {
  return write((u) => saveAsset(input, u), { roles: rolesWith('assets.edit') });
}
export async function addAssetCostAction(assetId: unknown, input: unknown) {
  return write((u) => addAssetCost(toId(assetId, 'asset'), input, u), { roles: rolesWith('assets.edit') });
}
export async function addVerificationAction(assetId: unknown, input: unknown) {
  return write((u) => addVerification(toId(assetId, 'asset'), input, u), { roles: rolesWith('assets.edit') });
}
export async function requestDisposalAction(assetId: unknown, input: unknown) {
  return write((u) => requestDisposal(toId(assetId, 'asset'), input, u), { roles: rolesWith('assets.edit') });
}
export async function decideDisposalAction(id: unknown, approve: unknown, remark: unknown) {
  return write((u) => decideDisposal(toId(id), approve === true, remark, u), { roles: ADMIN_ROLES });
}
export async function capexAction() {
  return write((u) => capexView(u), { roles: rolesWith('capex.view'), fallback: 'Failed to load' });
}
export async function saveCapexBudgetAction(input: unknown) {
  return write((u) => saveCapexBudget(input, u), { roles: ADMIN_ROLES });
}
export async function saveCapexProposalAction(input: unknown, submit: unknown) {
  return write((u) => saveCapexProposal(input, u, submit === true), { roles: ADMIN_ROLES });
}
export async function decideCapexAction(id: unknown, slot: unknown, approve: unknown, remark: unknown) {
  return write((u) => decideCapex(toId(id), slot === 2 ? 2 : 1, approve === true, remark, u), { roles: ADMIN_ROLES });
}
export async function commissionCapexAction(id: unknown, input: unknown) {
  return write((u) => commissionCapex(toId(id), input, u), { roles: ADMIN_ROLES });
}
