'use server';

import { read, cleanQuery, toId } from '@/lib/actionResult';
import { listFlags } from '@/modules/overview/server/flags';
import { canViewOrderTab, can } from '@/lib/auth/permissions';
import { assertCan, currentRole, moneySafe, withoutMoney } from '@/lib/useCanEdit';
import type { OrderFlag } from '@/modules/overview/types';
import { billingAgeing, listOverview, listOverviewFacet, orderSummary, overviewStats } from '@/modules/overview/server/query';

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

export async function orderSummaryAction(orderId: unknown) {
  return read(async () => {
    const s = await orderSummary(toId(orderId, 'order'));
    return { ...s, pipeline: await moneySafe(s.pipeline), flags: await flagsForRole(s.flags) };
  });
}

export async function billingAgeingAction(orderId?: unknown) {
  return read(async () => (await assertCan('billing.view'), billingAgeing(orderId === undefined || orderId === null || orderId === '' ? undefined : toId(orderId, 'order'))));
}
