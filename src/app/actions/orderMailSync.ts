'use server';

import { redirect } from 'next/navigation';
import { write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import type { AuthUser } from '@/lib/auth/server';
import type { Role } from '@/lib/auth/session';
import { confirmMailCandidate, dismissMailCandidate } from '@/modules/orderMails/server/sync';

// Orders › Mails to confirm (rule 230, Puja 11-12-2026): plain <form action> server actions through write() (role gate:
// orders.edit), then back to the list with ?msg= ("ERR:" = refused). Every decision is logged in edit_logs.

type Input = Record<string, unknown>;
const BACK = '/orders/mails-to-confirm';

function inputOf(fd: FormData): Input {
  const o: Input = {};
  for (const [k, v] of fd.entries()) if (typeof v === 'string') o[k] = v;
  return o;
}
async function run(fd: FormData, roles: Role[], fn: (u: AuthUser, i: Input) => Promise<string>) {
  const r = await write((u) => fn(u, inputOf(fd)), { roles });
  const b = String(fd.get('_back') ?? BACK);
  const u = new URL(b.startsWith('/') && !b.startsWith('//') ? b : BACK, 'http://x');
  u.searchParams.set('msg', (r.success ? r.data : `ERR:${r.error}`).slice(0, 600));
  redirect(u.pathname + u.search);
}

/** Confirm (a candidate order) or Choose order (any order by PO no.). */
export async function confirmMailForm(fd: FormData) {
  await run(fd, rolesWith('orders.edit'), (u, i) => confirmMailCandidate(Number(i.id), { orderId: i.orderId, poNumber: i.poNumber, note: i.note }, u));
}

/** Not an order mail (reason needed): never raised again. */
export async function dismissMailForm(fd: FormData) {
  await run(fd, rolesWith('orders.edit'), (u, i) => dismissMailCandidate(Number(i.id), i.reason, u));
}
