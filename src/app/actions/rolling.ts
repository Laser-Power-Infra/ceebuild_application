'use server';

import { redirect } from 'next/navigation';
import { write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';

// Rolling, delivery & unloading plan (Puja 08-12-2026): Purchase enters / fixes the mill plan rows. Plain <form action>
// server actions through write() (purchase.edit), then back to the page with ?msg=.

const BACK = '/purchase/rolling';
function backOf(fd: FormData) {
  const b = String(fd.get('_back') ?? BACK);
  return b.startsWith('/') && !b.startsWith('//') ? b : BACK;
}
function inputOf(fd: FormData): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) if (typeof v === 'string') o[k] = v;
  return o;
}
async function run(fd: FormData, fn: (user: Parameters<Parameters<typeof write>[0]>[0], i: Record<string, unknown>) => Promise<string>) {
  const back = backOf(fd);
  const r = await write((user) => fn(user, inputOf(fd)), { roles: rolesWith('purchase.edit') });
  const u = new URL(back, 'http://x');
  u.searchParams.set('msg', (r.success ? r.data || 'Saved.' : `ERR:${r.error}`).slice(0, 600));
  redirect(u.pathname + u.search);
}

export async function saveRollingForm(fd: FormData) {
  await run(fd, async (user, i) => {
    const { saveRolling } = await import('@/modules/purchase/server/rolling');
    return saveRolling(i, user);
  });
}

export async function rollingFixForm(fd: FormData) {
  await run(fd, async (user, i) => {
    const { rollingFix } = await import('@/modules/purchase/server/rolling');
    return rollingFix(i, user);
  });
}
