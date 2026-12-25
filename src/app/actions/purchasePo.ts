'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { UserError, write } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { markAck, runPurchasePoDaily, sendPo } from '@/modules/purchase/server/appPo';

// Purchase PO made in the app (rule 372) – Purchase home panel actions.
const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const BACK = '/purchase/home';

async function run(fn: (user: AuthUser) => Promise<string>) {
  const r = await write(fn, { roles: rolesWith('purchase.edit') });
  revalidatePath(BACK);
  const q = r.success ? `msg=${encodeURIComponent(r.data || 'Saved.')}` : `err=${encodeURIComponent(r.error)}`;
  redirect(`${BACK}?${q}#app-po`);
}

const idOf = (f: FormData) => {
  const id = Number(str(f, 'poId'));
  if (!Number.isInteger(id) || id <= 0) throw new UserError('Choose the PO.');
  return id;
};

export async function sendAppPoAction(f: FormData) {
  await run((u) => sendPo(idOf(f), { id: u.id, name: u.name }));
}

export async function ackAppPoAction(f: FormData) {
  await run((u) => markAck(idOf(f), str(f, 'promised') || null, { id: u.id, name: u.name }));
}

export async function runAppPoAction() {
  await run(async (u) => {
    const r = await runPurchasePoDaily({ id: u.id, name: u.name });
    return `POs made ${r.made.length}, send tried ${r.sent.length}, Tally linked ${r.linked}, follow-ups ${r.followups.length}.`;
  });
}
