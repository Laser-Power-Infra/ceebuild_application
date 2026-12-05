'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { write } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import type { Role } from '@/lib/auth/session';
import * as tk from '@/modules/finance/server/takeover';

// Takeover date + ready-stock list (Admin -> Company profile) (Puja 05-12-2026). No accounts entry in the app (Puja 05-12: entries stay in Tally, the app only highlights gaps).

const ADMIN: Role[] = ['Admin'];
const BILLS: Role[] = ['Admin', 'Accounts'];

async function run(f: FormData, fallback: string, roles: Role[], fn: (u: AuthUser) => Promise<string>) {
  const r = await write(fn, { roles });
  const b = String(f.get('back') ?? '');
  const back = b.startsWith('/') && !b.startsWith('//') ? b.split('?')[0] : fallback;
  revalidatePath(back);
  redirect(`${back}?${r.success ? `msg=${encodeURIComponent(r.data)}` : `err=${encodeURIComponent(r.error)}`}`);
}
const obj = (f: FormData) => Object.fromEntries([...f.entries()].filter(([, v]) => typeof v === 'string'));

export async function takeoverDateAction(f: FormData) {
  await run(f, '/admin/company', ADMIN, (u) => tk.saveTakeoverDate(obj(f), u));
}
export async function readyListUploadAction(f: FormData) {
  const file = f.get('file');
  await run(f, '/admin/company', ADMIN, (u) => tk.uploadReadyList(file instanceof File ? file : null, u));
}
export async function rerunReadyStockAction(f: FormData) {
  await run(f, '/finance/ready-stock', BILLS, (u) => tk.runReadyStockChecks(u, 'Re-run by hand'));
}
