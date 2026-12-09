'use server';

import { redirect } from 'next/navigation';
import { write } from '@/lib/actionResult';
import type { Role } from '@/lib/auth/session';
import { saveSaleCategory, setSaleCategoryActive, setSaleItemMaxLen } from '@/modules/bom/server/saleItemAdmin';

// Admin › Masters › Sale items (Puja 09-12-2026): plain <form action> server actions, Admin only; each redirects
// back to /admin/sale-items with ?msg= (ERR: prefix = error).

const ADMIN: Role[] = ['Admin'];
const BACK = '/admin/sale-items';

function inputOf(fd: FormData): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) if (typeof v === 'string') o[k] = v;
  return o;
}

async function run(fn: (user: Parameters<Parameters<typeof write>[0]>[0]) => Promise<string>) {
  const r = await write(fn, { roles: ADMIN });
  const msg = r.success ? r.data || 'Saved.' : `ERR:${r.error}`;
  redirect(`${BACK}?msg=${encodeURIComponent(msg.slice(0, 600))}`);
}

export async function saveSaleCategoryForm(fd: FormData) {
  const i = inputOf(fd);
  await run((u) => saveSaleCategory(i, u));
}

export async function setSaleCategoryActiveForm(fd: FormData) {
  const i = inputOf(fd);
  await run((u) => setSaleCategoryActive(Number(i.id) || 0, i.active === 'YES', u));
}

export async function setSaleItemMaxLenForm(fd: FormData) {
  const i = inputOf(fd);
  await run((u) => setSaleItemMaxLen(i.maxLenMm, u));
}
