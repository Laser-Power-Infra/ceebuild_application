'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan } from '@/lib/useCanEdit';
import { obj } from '@/modules/registers/server/parse';
import * as x from '@/modules/purchaseExtras/server/extras';
import * as sg from '@/modules/purchaseExtras/server/suggestions';
import * as mis from '@/modules/purchaseExtras/server/monthlyMis';
import * as vc from '@/modules/admin/server/vendorChecks';
import { listVendorApprovals } from '@/modules/admin/server/masters';
import * as nom from '@/modules/inspection/server/nominations';

// Round 3 (02-12-2026): purchase extras (WP7), vendor GSTIN / documents grace (WP8), inspection
// nominations + inspector register (WP9).

const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));

// ---- WP7 purchase extras
export async function purchaseExtrasAction() {
  return read(async () => {
    await assertCan('purchasePlan.view');
    const [deliveries, cash, rules] = await Promise.all([x.deliveries(), x.listCashBuys(), x.acceptanceRules()]);
    return { deliveries, cash, rules };
  });
}
/** Monthly purchase MIS (Puja 11-12-2026): Tally T05 purchases + app receipts not yet booked (bill pending), POs, GRN. */
export async function purchaseMisAction(month: unknown) {
  return read(async () => {
    await assertCan('purchasePlan.view');
    const m = /^\d{4}-\d{2}$/.test(s(month)) ? s(month) : new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 7);
    return mis.purchaseMonthlyMis(m);
  });
}
export async function vendorRatingsAction() {
  return read(async () => {
    await assertCan('purchasePlan.view');
    return x.vendorRatings();
  });
}
export async function saveRatingReviewAction(partyId: unknown, input: unknown) {
  return write((u) => x.saveRatingReview(toId(partyId, 'vendor'), obj(input), u), { roles: rolesWith('purchase.approve') });
}
export async function saveAcceptanceRuleAction(input: unknown) {
  return write((u) => x.saveAcceptanceRule(obj(input), u), { roles: rolesWith('purchase.approve') });
}
export async function deleteAcceptanceRuleAction(id: unknown) {
  return write((u) => x.deleteAcceptanceRule(toId(id, 'rule'), u), { roles: rolesWith('purchase.approve') });
}
export async function checkReceiptAction(proposalId: unknown, input: unknown) {
  return write((u) => x.checkReceipt(toId(proposalId, 'PO'), obj(input), u), { roles: rolesWith('purchase.propose') });
}
export async function addVendorAckAction(proposalId: unknown, input: unknown) {
  return write((u) => x.addVendorAck(toId(proposalId, 'PO'), obj(input), u), { roles: rolesWith('purchase.propose') });
}
export async function createCashBuyAction(input: unknown) {
  return write((u) => x.createCashBuy(obj(input), u), { roles: rolesWith('purchase.propose') });
}
export async function attachCashBillAction(id: unknown, key: unknown, name: unknown) {
  return write((u) => x.attachCashBill(toId(id, 'purchase'), key, name, u), { roles: rolesWith('purchase.propose') });
}
export async function decideCashBuyAction(id: unknown, approve: unknown, remark: unknown) {
  return write((u) => x.decideCashBuy(toId(id, 'purchase'), approve === true, s(remark), u), { roles: rolesWith('purchase.approve') });
}

// ---- WP7 AI vendor suggestions (Admin presses "Suggest"; one guarded AI call)
export async function vendorSuggestionsAction() {
  return read(async () => {
    await assertCan('purchase.approve');
    return sg.listSuggestions();
  });
}
export async function suggestVendorsAction(input: unknown) {
  return write((u) => sg.suggestVendors(obj(input), u), { roles: rolesWith('purchase.approve'), fallback: 'Could not get suggestions' });
}
export async function decideSuggestionAction(id: unknown, decision: unknown, input: unknown) {
  return write((u) => sg.decideSuggestion(toId(id, 'suggestion'), s(decision), obj(input), u), { roles: rolesWith('purchase.approve') });
}
export async function addExclusionAction(input: unknown) {
  return write((u) => sg.addExclusion(obj(input), u), { roles: rolesWith('purchase.approve') });
}
export async function removeExclusionAction(id: unknown) {
  return write((u) => sg.removeExclusion(toId(id, 'exclusion'), u), { roles: rolesWith('purchase.approve') });
}

// ---- WP8 vendor approval: GSTIN check, documents grace, holds
export async function recordGstCheckAction(partyId: unknown, input: unknown) {
  return write((u) => vc.recordGstCheck(toId(partyId, 'vendor'), input, u), { roles: rolesWith('vendors.edit') });
}
export async function startDocsGraceAction(partyId: unknown, input: unknown) {
  return write((u) => vc.startDocsGrace(toId(partyId, 'vendor'), input, u), { roles: rolesWith('vendors.edit') });
}
export async function applyVendorHoldsAction() {
  return write(
    async (u) => {
      const list = await listVendorApprovals();
      return vc.applyDocHolds(list.rows.map((r) => ({ partyId: r.partyId, name: r.name, vendorStatus: r.vendorStatus, docReasons: r.docReasons })), u);
    },
    { roles: rolesWith('vendors.edit') },
  );
}

// ---- WP9 inspection nominations + inspector register
export async function orderNominationsAction(orderId: unknown) {
  return read(async () => {
    await assertCan('registers.view');
    return nom.orderNominations(toId(orderId, 'order'));
  });
}
export async function saveNominationAction(orderId: unknown, input: unknown) {
  return write((u) => nom.saveNomination(toId(orderId, 'order'), input, u), { roles: rolesWith('inspectionCall.raise') });
}
export async function deleteNominationAction(id: unknown) {
  return write((u) => nom.deleteNomination(toId(id, 'nomination'), u), { roles: rolesWith('inspectionCall.raise') });
}
export async function readNominationLetterAction(fileKey: unknown, fileName: unknown) {
  return write(() => nom.readNominationLetter(fileKey, fileName), { roles: rolesWith('inspectionCall.raise'), fallback: 'Could not read the letter – enter the details by hand' });
}
export async function inspectorRegisterAction() {
  return read(async () => {
    await assertCan('registers.view');
    return nom.inspectorRegister();
  });
}
export async function saveInspectorAction(id: unknown, input: unknown) {
  return write((u) => nom.saveInspector(id ? toId(id, 'inspector') : null, input, u), { roles: rolesWith('inspectionCall.raise') });
}
