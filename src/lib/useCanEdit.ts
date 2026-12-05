import 'server-only';
import { notFound } from 'next/navigation';
import { getSessionUser } from '@/lib/auth/server';
import { can, isMoneyKey, redactMoney, type AppRole, type Capability } from '@/lib/auth/permissions';
import type { TableQuery } from '@/components/data-table/types';
import { UserError } from '@/lib/actionResult';

/** Role of the signed-in user for UI gating ('Guest' when not signed in). Server actions re-check. */
export async function currentRole(): Promise<AppRole> {
  const user = await getSessionUser().catch(() => null);
  return user?.role ?? 'Guest';
}

/** True when the current user (or guest) holds `cap`. */
export async function currentCan(cap: Capability): Promise<boolean> {
  return can(await currentRole(), cap);
}

/** Inside read()/write(): stop with a user-facing error when the current user lacks `cap`. */
export async function assertCan(cap: Capability): Promise<void> {
  if (!(await currentCan(cap))) throw new UserError('Your account cannot view this.');
}

/** In a page: 404 when the current user lacks `cap`. */
export async function pageRequires(cap: Capability): Promise<AppRole> {
  const role = await currentRole();
  if (!can(role, cap)) notFound();
  return role;
}

/**
 * Server-side money redaction for roles without money.view (Production): table pages lose their money
 * columns and totals, and cannot be sorted by them. Use around read actions that return Rs / rates.
 */
export async function withoutMoney<R extends { rows: object[]; meta?: object | null }>(query: TableQuery, load: (q: TableQuery) => Promise<R>): Promise<R> {
  if (await currentCan('money.view')) return load(query);
  const q = query.sort && isMoneyKey(query.sort.key) ? { ...query, sort: null } : query;
  const page = await load(q);
  return { ...page, rows: page.rows.map((r) => redactMoney(r)), meta: page.meta ? redactMoney(page.meta) : page.meta };
}

/** One record with its money fields nulled unless the current user may see money. */
export async function moneySafe<T extends object>(obj: T): Promise<T> {
  return (await currentCan('money.view')) ? obj : redactMoney(obj);
}

/**
 * Order detail for the current role: PO value / prices only with money.view, the quotation lines only
 * with dockets.view (Production gets neither).
 */
export async function moneySafeOrder<T extends { lines: object[] } | null>(input: T): Promise<T> {
  if (!input) return input;
  const role = await currentRole();
  // The client PO copy carries PO values and rates: only for roles with po.view (not Production).
  const order: NonNullable<T> = 'poCopy' in input && input.poCopy && !can(role, 'po.view') ? { ...input, poCopy: null } : input;
  if (can(role, 'money.view') && can(role, 'dockets.view')) return order;
  const o = can(role, 'money.view') ? order : redactMoney(order);
  return { ...o, lines: can(role, 'dockets.view') ? order.lines.map((l) => (can(role, 'money.view') ? l : redactMoney(l))) : [] };
}
