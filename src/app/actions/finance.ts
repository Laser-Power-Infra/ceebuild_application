'use server';

import { read, toId, write } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { addReconNote, getReconciliation, saveReconSettings } from '@/modules/finance/server/reconcile';
import { assertCan } from '@/lib/useCanEdit';
import { getFinanceOverview, getOrderProfit } from '@/modules/finance/server/profit';
import { getPayablesSummary, getReceivablesSummary } from '@/modules/finance/server/outstanding';
import { tallyStatus } from '@/modules/finance/server/tallyImport';
import { getTallyRows } from '@/modules/finance/server/voucher';
import { decideTallyLink, listTallyLinks, refreshTallyLinks } from '@/modules/finance/server/tallyLinks';

// Financial module (Puja 01-12-2026). Profit needs money.view; receivables / payables / Tally rows billing.view.

export async function financeOverviewAction() {
  return read(async () => {
    await assertCan('money.view');
    return getFinanceOverview();
  });
}
export async function orderProfitAction(orderId: unknown) {
  return read(async () => {
    await assertCan('money.view');
    return getOrderProfit(toId(orderId, 'order'));
  });
}
export async function receivablesAction() {
  return read(async () => {
    await assertCan('billing.view');
    return getReceivablesSummary();
  });
}
export async function payablesAction() {
  return read(async () => {
    await assertCan('billing.view');
    return getPayablesSummary();
  });
}
export async function tallyStatusAction() {
  return read(async () => {
    await assertCan('billing.view');
    return tallyStatus();
  });
}
export async function tallyRowsAction(table: unknown, id: unknown, q: unknown) {
  return read(async () => {
    await assertCan('billing.view');
    return getTallyRows(String(table ?? ''), { id: id ? String(id) : null, q: q ? String(q) : null });
  });
}

// ---- Reconciliation (Puja 01-12-2026 "Key checks"): view = billing.view; remarks = editors; tolerances = Admin.
export async function reconciliationAction() {
  return read(async () => {
    await assertCan('billing.view');
    return getReconciliation();
  });
}
export async function reconNoteAction(key: unknown, status: unknown, remark: unknown) {
  return write(async (user) => {
    await assertCan('billing.view');
    return addReconNote(key, status, remark, user);
  });
}
// Tally link table (user 05-12-2026): save the matches, list them, confirm / reject (Admin).
export async function tallyLinksRefreshAction() {
  return write(async () => {
    await assertCan('billing.view');
    return refreshTallyLinks();
  });
}
export async function tallyLinksListAction(status: unknown) {
  return read(async () => {
    await assertCan('billing.view');
    return listTallyLinks(['AUTO', 'CONFIRMED', 'REJECTED'].includes(String(status)) ? String(status) : null, 200);
  });
}
export async function tallyLinkDecideAction(id: unknown, decision: unknown, remark: unknown) {
  return write((user) => decideTallyLink(toId(id), decision === 'REJECTED' ? 'REJECTED' : 'CONFIRMED', remark, user), { roles: ADMIN_ROLES });
}
export async function reconSettingsAction(input: unknown) {
  return write((user) => saveReconSettings(input && typeof input === 'object' ? (input as Record<string, unknown>) : {}, user), { roles: ADMIN_ROLES });
}

// Puja 20-12-2026: stage where extra cost came, per order (rules only).
export async function orderCostRemarksAction() {
  return read(async () => {
    await assertCan('money.view');
    const { orderCostRemarks } = await import('@/modules/finance/server/costRemarks');
    return orderCostRemarks();
  });
}
