'use server';

import { redirect } from 'next/navigation';
import { write } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';

// WhatsApp Follow-up tab (Puja 21-12-2026): plain <form action> server actions, Admin only (write() is the role gate);
// each redirects back to the tab with ?msg=. Pages show the tab read-only to anyone with the admin-panel capability.

const m = () => import('@/modules/waFollowup/server/service');
type Fn = (u: AuthUser, i: Record<string, string>) => Promise<string>;

async function run(fd: FormData, fn: Fn) {
  const raw = String(fd.get('_back') ?? '/admin/whatsapp-followup');
  const back = raw.startsWith('/admin/whatsapp-followup') ? raw : '/admin/whatsapp-followup';
  const input: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === 'string') input[k] = v;
  const r = await write((u) => fn(u, input), { roles: ['Admin'] });
  const msg = r.success ? r.data || 'Done.' : `ERR:${r.error}`;
  const u = new URL(back, 'http://x');
  u.searchParams.set('msg', msg.slice(0, 600));
  redirect(u.pathname + u.search + u.hash);
}

export async function runFollowupsForm(fd: FormData) {
  await run(fd, async (u, i) => {
    const r = await (await m()).runFollowups({ by: u.name, dryRun: i.dry === '1' });
    return JSON.stringify(r).slice(0, 500);
  });
}
export async function createFollowupForm(fd: FormData) {
  await run(fd, async (u, i) => (await m()).createManual(i, u));
}
export async function sendFollowupNowForm(fd: FormData) {
  await run(fd, async (u, i) => (await m()).sendNow(Number(i.id) || 0, u));
}
export async function markFollowupRepliedForm(fd: FormData) {
  await run(fd, async (u, i) => (await m()).markRepliedManual(Number(i.id) || 0, i.reply, u));
}
export async function saveFollowupTypeForm(fd: FormData) {
  await run(fd, async (u, i) => (await m()).saveType(i, u));
}
