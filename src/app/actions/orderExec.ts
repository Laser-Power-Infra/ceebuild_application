'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { can, rolesWith } from '@/lib/auth/permissions';
import { currentRole } from '@/lib/useCanEdit';
import * as setup from '@/modules/orderExec/server/setup';
import * as drive from '@/modules/orderExec/server/drive';
import * as logistics from '@/modules/orderExec/server/logistics';
import * as credit from '@/modules/orderExec/server/credit';
import * as plan from '@/modules/orderExec/server/plan';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import * as purchase from '@/modules/orderExec/server/purchase';
import * as views from '@/modules/orderExec/server/orderViews';

// Order set-up / contract review, Drive folders, master plan, logistics, LD & credit, purchase (spec 7C / 7D, 02-12-2026).
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');
async function needMoney() {
  if (!can(await currentRole(), 'money.view')) throw new UserError('Your role cannot see amounts.');
}
async function needPo() {
  if (!can(await currentRole(), 'po.view')) throw new UserError('Your role cannot see PO terms.');
}

// ---- order set-up / contract review
export async function getOrderSetupAction(orderId: unknown) {
  return read(async () => {
    await needPo();
    return setup.getOrderSetup(toId(orderId, 'order'));
  });
}
export async function runContractReviewAction(orderId: unknown, force: unknown) {
  return write((u) => setup.runContractReview(toId(orderId, 'order'), u, { force: force === true }), { roles: rolesWith('setup.edit') });
}
export async function runContractReviewAllAction() {
  return write((u) => setup.runForAllOpen(u), { roles: rolesWith('setup.approve') });
}
export async function updateReviewRowAction(id: unknown, input: unknown) {
  return write((u) => setup.updateReviewRow(toId(id, 'row'), obj(input), u), { roles: rolesWith('setup.edit') });
}
/** "Accept AI" on one row (rowId) or on every undecided row (rowId null); additional points only Puja. */
export async function acceptAiAdviceAction(orderId: unknown, rowId: unknown) {
  return write((u) => setup.acceptAiAdvice(toId(orderId, 'order'), rowId === null || rowId === undefined ? null : toId(rowId, 'row'), u), { roles: rolesWith('setup.edit') });
}
export async function addOtherTermAction(orderId: unknown, input: unknown) {
  return write((u) => setup.addOtherTerm(toId(orderId, 'order'), obj(input), u), { roles: rolesWith('setup.edit') });
}
export async function deleteReviewRowAction(id: unknown) {
  return write((u) => setup.deleteReviewRow(toId(id, 'row'), u), { roles: rolesWith('setup.edit') });
}
export async function saveOrderSettingsAction(orderId: unknown, input: unknown) {
  return write((u) => setup.saveOrderSettings(toId(orderId, 'order'), obj(input), u), { roles: rolesWith('setup.edit') });
}
export async function submitReviewAction(orderId: unknown) {
  return write((u) => setup.submitReview(toId(orderId, 'order'), u), { roles: rolesWith('setup.edit') });
}
export async function decideReviewAction(orderId: unknown, approve: unknown, remark: unknown) {
  return write((u) => setup.decideReview(toId(orderId, 'order'), approve === true, str(remark), u), { roles: rolesWith('setup.approve') });
}
export async function setSetupLockAction(orderId: unknown, locked: unknown) {
  return write((u) => setup.setLock(toId(orderId, 'order'), locked === true, u), { roles: rolesWith('setup.approve') });
}
export async function kickoffAction(orderId: unknown, note: unknown) {
  return write((u) => setup.kickoff(toId(orderId, 'order'), str(note), u), { roles: rolesWith('setup.edit') });
}
export async function deviationLetterAction(orderId: unknown) {
  return write((u) => setup.deviationLetter(toId(orderId, 'order'), u), { roles: rolesWith('setup.edit'), fallback: 'Could not make the letter' });
}
export async function setupListAction() {
  return read(async () => {
    await needPo();
    return setup.setupList();
  });
}

// ---- Drive folders
export async function driveFoldersAction(orderId: unknown) {
  return read(() => drive.listDriveFolders(toId(orderId, 'order')));
}
export async function requestDriveFoldersAction(orderId: unknown) {
  return write((u) => drive.requestDriveFolders(toId(orderId, 'order'), u), { roles: rolesWith('setup.edit') });
}
export async function ackOutsideEditAction(orderId: unknown, key: unknown) {
  return write((u) => drive.ackOutsideEdit(toId(orderId, 'order'), str(key), u), { roles: rolesWith('setup.edit') });
}

// ---- order views
export async function orderPendingAction(orderId: unknown) {
  return read(async () => views.orderPending(toId(orderId, 'order'), can(await currentRole(), 'money.view')));
}
/** Stage tiles: % complete per head, days taken / left, expected end per stage, expected delivery vs due. */
export async function orderStageTilesAction(orderId: unknown) {
  return read(() => views.orderStageTiles(toId(orderId, 'order')));
}
export async function orderExecutionPlanAction(orderId: unknown) {
  return read(() => views.orderExecutionPlan(toId(orderId, 'order')));
}
export async function orderInspectionPlanAction(orderId: unknown) {
  return read(() => views.orderInspectionPlan(toId(orderId, 'order')));
}

// ---- master production plan
export async function masterPlanAction() {
  return read(async () => {
    const all = await plan.masterPlan();
    // Factory screen (Production plan & machines › Master plan, rule 241 – Puja 11-12-2026): every order is its works
    // order no. WO-<id>; no client PO / party is sent to the page.
    const p = { ...all, rows: all.rows.map((r) => ({ ...r, po: worksOrderNo(r.orderId), client: null })) };
    if (can(await currentRole(), 'money.view')) return p;
    return { ...p, bottlenecks: p.bottlenecks.map((b) => ({ ...b, options: b.options.map((o) => ({ ...o, costRs: 0 })) })) };
  });
}
export async function setPlanPriorityAction(orderId: unknown, input: unknown) {
  return write((u) => plan.setPlanPriority(toId(orderId, 'order'), obj(input), u), { roles: rolesWith('setup.approve') });
}

// ---- logistics
export async function vehicleTypesAction() {
  return read(() => logistics.vehicleTypes());
}
export async function saveVehicleTypeAction(input: unknown) {
  return write((u) => logistics.saveVehicleType(obj(input), u), { roles: rolesWith('settings.edit') });
}
export async function listVehicleIndentsAction(filter: unknown) {
  const f = obj(filter);
  return read(async () => {
    const rows = await logistics.listVehicleIndents({ orderId: f.orderId ? toId(f.orderId, 'order') : undefined, open: f.open === true });
    if (can(await currentRole(), 'money.view')) return rows;
    return rows.map((r) => ({ ...r, approvedAmount: null, quotes: [] }));
  });
}
export async function createVehicleIndentAction(input: unknown) {
  return write((u) => logistics.createVehicleIndent(obj(input), u), { roles: rolesWith('vehicle.indent') });
}
export async function addQuoteAction(indentId: unknown, input: unknown) {
  return write((u) => logistics.addQuote(toId(indentId, 'vehicle indent'), obj(input), u), { roles: rolesWith('logistics.edit') });
}
export async function approveQuoteAction(quoteId: unknown) {
  return write((u) => logistics.approveQuote(toId(quoteId, 'quote'), u), { roles: rolesWith('logistics.approve') });
}
export async function updateVehicleIndentAction(id: unknown, input: unknown) {
  return write((u) => logistics.updateVehicleIndent(toId(id, 'vehicle indent'), obj(input), u), { roles: rolesWith('vehicle.indent') });
}
export async function deleteVehicleIndentAction(id: unknown) {
  return write((u) => logistics.deleteVehicleIndent(toId(id, 'vehicle indent'), u), { roles: rolesWith('logistics.edit') });
}
export async function ownVehicleDaysAction() {
  return read(() => logistics.ownVehicleDays());
}
export async function dispatchChecksAction(filter: unknown) {
  const f = obj(filter);
  return read(() => logistics.dispatchChecks({ orderId: f.orderId ? toId(f.orderId, 'order') : undefined, inTransitOnly: f.inTransitOnly === true }));
}
export async function saveTrackingAction(dispatchId: unknown, input: unknown) {
  return write((u) => logistics.saveTracking(toId(dispatchId, 'dispatch'), obj(input), u), { roles: rolesWith('logistics.edit') });
}
export async function addTrackingUpdateAction(trackingId: unknown, input: unknown) {
  return write((u) => logistics.addTrackingUpdate(toId(trackingId, 'tracking'), obj(input), u), { roles: rolesWith('logistics.edit') });
}
export async function packingTicksAction(orderId: unknown) {
  return read(() => logistics.packingTicks(toId(orderId, 'order')));
}
export async function tickBundleAction(lineId: unknown, ticked: unknown) {
  return write((u) => logistics.tickBundle(toId(lineId, 'line'), ticked === true, u), { roles: rolesWith('bundle.tick') });
}

// ---- LD exposure + client credit
export async function orderLdAction(orderId: unknown) {
  return read(async () => {
    await needMoney();
    return credit.orderLd(toId(orderId, 'order'));
  });
}
export async function ldListAction() {
  return read(async () => {
    await needMoney();
    return credit.ldList();
  });
}
export async function addLdEventAction(orderId: unknown, input: unknown) {
  return write((u) => credit.addLdEvent(toId(orderId, 'order'), obj(input), u), { roles: rolesWith('credit.edit') });
}
export async function deleteLdEventAction(id: unknown) {
  return write((u) => credit.deleteLdEvent(toId(id, 'event'), u), { roles: rolesWith('credit.edit') });
}
export async function markDelayedNotifiedAction(orderId: unknown) {
  return write((u) => credit.markDelayedNotified(toId(orderId, 'order'), u), { roles: rolesWith('credit.edit') });
}
export async function clientCreditListAction() {
  return read(async () => {
    await needMoney();
    return credit.clientCreditList();
  });
}
export async function saveClientCreditAction(input: unknown) {
  return write((u) => credit.saveClientCredit(obj(input), u), { roles: rolesWith('credit.approve') });
}
export async function runCreditCheckAction(input: unknown) {
  const f = obj(input);
  return write(
    (u) =>
      credit.runCreditCheck(
        { stage: str(f.stage), partyName: str(f.partyName) || null, orderId: f.orderId ? toId(f.orderId, 'order') : null, dispatchId: f.dispatchId ? toId(f.dispatchId, 'dispatch') : null, amount: f.amount === undefined || f.amount === '' ? null : Number(f.amount) },
        u,
      ),
    { roles: rolesWith('credit.edit') },
  );
}
export async function decideCreditCheckAction(id: unknown, approve: unknown, remark: unknown) {
  return write((u) => credit.decideCreditCheck(toId(id, 'check'), approve === true, str(remark), u), { roles: rolesWith('credit.approve') });
}
export async function listCreditChecksAction(filter: unknown) {
  const f = obj(filter);
  return read(async () => {
    await needMoney();
    return credit.listCreditChecks({ orderId: f.orderId ? toId(f.orderId, 'order') : undefined, open: f.open === true });
  });
}
export async function generateRemindersAction() {
  return write((u) => credit.generateReminders(u), { roles: rolesWith('credit.edit') });
}
export async function listRemindersAction(filter: unknown) {
  const f = obj(filter);
  return read(async () => {
    await needMoney();
    return credit.listReminders({ orderId: f.orderId ? toId(f.orderId, 'order') : undefined, open: f.open === true });
  });
}
export async function markReminderAction(id: unknown, note: unknown) {
  return write((u) => credit.markReminder(toId(id, 'reminder'), str(note), u), { roles: rolesWith('credit.edit') });
}

// ---- purchase
export async function purchaseOverviewAction() {
  return read(async () => {
    // RM purchase plan: office + the Purchase role (backlog 3.2 menu check, 10-12-2026).
    if (!can(await currentRole(), 'purchasePlan.view')) throw new UserError('Your role cannot see the RM purchase plan.');
    const [tiles, suppliers, proposals, checklist] = await Promise.all([purchase.sectionTiles(), purchase.supplierList(), purchase.listProposals(), purchase.checklistItems()]);
    return { tiles, suppliers, proposals, checklist };
  });
}
export async function orderSectionTilesAction(orderId: unknown) {
  return read(() => purchase.sectionTiles(toId(orderId, 'order')));
}
export async function createProposalAction(input: unknown) {
  return write((u) => purchase.createProposal(obj(input), u), { roles: rolesWith('purchase.propose') });
}
export async function decideProposalAction(id: unknown, approve: unknown, remark: unknown) {
  return write((u) => purchase.decideProposal(toId(id, 'PO'), approve === true, str(remark), u), { roles: rolesWith('purchase.approve') });
}
export async function updateProposalDeliveryAction(id: unknown, input: unknown) {
  return write((u) => purchase.updateProposalDelivery(toId(id, 'PO'), obj(input), u), { roles: rolesWith('purchase.propose') });
}
export async function addPurchaseFollowupAction(id: unknown, input: unknown) {
  return write((u) => purchase.addFollowup(toId(id, 'PO'), obj(input), u), { roles: rolesWith('purchase.propose') });
}
export async function cancelProposalAction(id: unknown) {
  return write((u) => purchase.cancelProposal(toId(id, 'PO'), u), { roles: rolesWith('purchase.propose') });
}

// ---- settings (Admin)
export async function execSettingsAdminAction() {
  return read(() => views.settingsAdmin());
}
export async function updateExecSettingAction(key: unknown, value: unknown) {
  return write((u) => views.updateExecSetting(str(key), str(value), u), { roles: rolesWith('settings.edit') });
}
export async function updateContractStandardAction(paramKey: unknown, input: unknown) {
  return write((u) => views.updateContractStandard(str(paramKey), obj(input), u), { roles: rolesWith('settings.edit') });
}
export async function addChecklistItemAction(input: unknown) {
  return write((u) => views.addChecklistItem(obj(input), u), { roles: rolesWith('settings.edit') });
}
export async function setChecklistItemActiveAction(id: unknown, active: unknown) {
  return write((u) => views.setChecklistItemActive(toId(id, 'item'), active === true, u), { roles: rolesWith('settings.edit') });
}
