'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { ADMIN_ROLES, EDITOR_ROLES } from '@/lib/auth/server';
import { can, rolesWith } from '@/lib/auth/permissions';
import { currentRole } from '@/lib/useCanEdit';
import * as x from '@/modules/orderExec/server/logisticsExtras';
import * as leads from '@/modules/growth/server/leads';
import { saveSocialChannel, socialChannels } from '@/modules/growth/server/social';

// WP11 logistics extras + WP12 lead intake / social channels (02-12-2026 r3).
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const ids = (v: unknown) => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
async function needMoney() {
  if (!can(await currentRole(), 'money.view')) throw new UserError('Your role cannot see amounts.');
}

// ---- gate arrival / detention / truck photo
export async function tripLogsAction(indentIds: unknown) {
  return read(async () => {
    const rows = await x.tripLogs(ids(indentIds));
    if (can(await currentRole(), 'money.view')) return rows;
    return rows.map((r) => ({ ...r, detentionRs: null, detentionText: r.detentionText.replace(/ = Rs .*$|Rs \d+/g, '') }));
  });
}
export async function saveTripLogAction(indentId: unknown, input: unknown) {
  return write((u) => x.saveTripLog(toId(indentId, 'vehicle indent'), obj(input), u), { roles: rolesWith('vehicle.indent') });
}
export async function addTripPhotoAction(indentId: unknown, key: unknown) {
  return write((u) => x.addTripPhoto(toId(indentId, 'vehicle indent'), String(key ?? ''), u), { roles: rolesWith('vehicle.indent') });
}
export async function approveDetentionAction(indentId: unknown, approve: unknown) {
  return write((u) => x.approveDetention(toId(indentId, 'vehicle indent'), approve === true, u), { roles: rolesWith('logistics.approve') });
}

// ---- tracking extras / POD
export async function trackingExtAction(trackingIds: unknown) {
  return read(() => x.trackingExt(ids(trackingIds)));
}
export async function savePodAction(trackingId: unknown, input: unknown) {
  return write((u) => x.savePod(toId(trackingId, 'tracking'), obj(input), u), { roles: rolesWith('logistics.edit') });
}
export async function logisticsBoardAction() {
  return read(async () => ({ delayed: await x.delayedDispatches(), unbilledTrips: await x.unbilledTrips() }));
}

// ---- transporter bills (money)
export async function listTransporterBillsAction() {
  return read(async () => {
    await needMoney();
    return x.listTransporterBills();
  });
}
export async function saveTransporterBillAction(id: unknown, input: unknown) {
  return write(async (u) => {
    await needMoney();
    return x.saveTransporterBill(id === null || id === undefined || id === '' ? null : toId(id, 'bill'), obj(input), u);
  }, { roles: rolesWith('logistics.edit') });
}
export async function rematchTransporterBillAction(id: unknown) {
  return write(() => x.matchBill(toId(id, 'bill')), { roles: rolesWith('logistics.edit') });
}
export async function acceptBillLineAction(lineId: unknown, note: unknown) {
  return write((u) => x.acceptBillLine(toId(lineId, 'line'), String(note ?? ''), u), { roles: rolesWith('logistics.approve') });
}
export async function passTransporterBillAction(id: unknown) {
  return write((u) => x.passTransporterBill(toId(id, 'bill'), u), { roles: rolesWith('logistics.approve') });
}
export async function deleteTransporterBillAction(id: unknown) {
  return write((u) => x.deleteTransporterBill(toId(id, 'bill'), u), { roles: rolesWith('logistics.edit') });
}

// ---- leads (growth)
export async function saveLeadSourceAction(code: unknown, input: unknown) {
  return write((u) => leads.saveLeadSource(String(code ?? ''), obj(input), u), { roles: ADMIN_ROLES });
}
export async function pullLeadsNowAction() {
  return write(() => leads.runLeadPull(), { roles: ADMIN_ROLES });
}
export async function leadToEnquiryAction(id: unknown) {
  return write((u) => leads.enquiryFromLead(toId(id, 'lead'), u), { roles: EDITOR_ROLES });
}
export async function ignoreLeadAction(id: unknown, note: unknown) {
  return write((u) => leads.ignoreLead(toId(id, 'lead'), String(note ?? ''), u), { roles: EDITOR_ROLES });
}

// ---- social channels (settings only; publishing stays stubbed)
export async function socialChannelsAction() {
  return read(() => socialChannels());
}
export async function saveSocialChannelAction(platform: unknown, input: unknown) {
  return write((u) => saveSocialChannel(String(platform ?? ''), obj(input), u), { roles: ADMIN_ROLES });
}
