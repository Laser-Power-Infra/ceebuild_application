'use server';

import { read, cleanQuery, toId } from '@/lib/actionResult';
import { listFlags, masterFlags } from '@/modules/overview/server/flags';
import { canViewOrderTab, can } from '@/lib/auth/permissions';
import { assertCan, currentCan, currentRole, moneySafe, withoutMoney } from '@/lib/useCanEdit';
import type { OrderFlag } from '@/modules/overview/types';
import { billingAgeing, listOverview, listOverviewFacet, orderSummary, overviewStats, stateSummary } from '@/modules/overview/server/query';

/** Flags fixed on a tab the role cannot open (billing for Production) are left out; they carry Rs amounts. */
async function flagsForRole(flags: OrderFlag[]) {
  const role = await currentRole();
  return can(role, 'money.view') && can(role, 'billing.view') ? flags : flags.filter((f) => canViewOrderTab(role, f.tab) && !/Rs/.test(f.detail));
}

export async function listOverviewAction(query: unknown) {
  return read(() => withoutMoney(cleanQuery(query), listOverview));
}

export async function listOverviewFacetAction(key: unknown, query: unknown) {
  return read(() => listOverviewFacet(String(key), cleanQuery(query)));
}

export async function overviewStatsAction() {
  return read(async () => moneySafe(await overviewStats()));
}

export async function listFlagsAction() {
  return read(async () => flagsForRole(await listFlags()));
}

/** C2: stale zinc / steel rate flags (masters, not orders). */
export async function masterFlagsAction() {
  // The details carry Rs rates (zinc / steel): left out for roles without money.view.
  return read(async () => ((await currentCan('money.view')) ? masterFlags() : []));
}

/** State-wise orders in hand and dispatches; Rs left out for roles without money.view. */
export async function stateSummaryAction() {
  return read(async () => {
    const [rows, role] = await Promise.all([stateSummary(), currentRole()]);
    return can(role, 'money.view') ? rows : rows.map((r) => ({ ...r, billedRs: null }));
  });
}

export async function orderSummaryAction(orderId: unknown) {
  return read(async () => {
    const s = await orderSummary(toId(orderId, 'order'));
    return { ...s, pipeline: await moneySafe(s.pipeline), flags: await flagsForRole(s.flags) };
  });
}

export async function billingAgeingAction(orderId?: unknown) {
  return read(async () => (await assertCan('billing.view'), billingAgeing(orderId === undefined || orderId === null || orderId === '' ? undefined : toId(orderId, 'order'))));
}
