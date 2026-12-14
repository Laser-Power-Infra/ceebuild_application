'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { write } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import type { Role } from '@/lib/auth/session';
import * as ps from '@/modules/purchase/server/section';

// Purchase section (Puja 05-12-2026): form posts from /purchase. Every action reloads the page with ?msg= / ?err=.

const str = (f: FormData, k: string) => String(f.get(k) ?? '');
const obj = (f: FormData) => {
  const o: Record<string, unknown> = {};
  for (const [k, v] of f.entries()) {
    if (k.startsWith('$') || typeof v !== 'string') continue;
    // Ticked lines / vendors come as repeated fields.
    if (k === 'refs' || k === 'vendorIds') o[k] = [...((o[k] as string[] | undefined) ?? []), v];
    else o[k] = v;
  }
  return o;
};

function backTo(f: FormData) {
  const b = str(f, 'back');
  const u = new URL(b.startsWith('/') && !b.startsWith('//') ? b : '/purchase/section', 'http://x');
  u.searchParams.delete('msg');
  u.searchParams.delete('err');
  return `${u.pathname}${u.search}`;
}

async function run(f: FormData, roles: Role[], fn: (user: AuthUser) => Promise<string>) {
  const r = await write(fn, { roles });
  const back = backTo(f);
  revalidatePath('/purchase/section');
  const q = r.success ? `msg=${encodeURIComponent(r.data || 'Saved.')}` : `err=${encodeURIComponent(r.error)}`;
  redirect(`${back}${back.includes('?') ? '&' : '?'}${q}`);
}

const EDIT = () => rolesWith('purchase.edit');
const APPROVE = () => rolesWith('purchase.approve');

export async function tallyPoAction(f: FormData) {
  await run(f, EDIT(), (u) => ps.recordTallyPo(obj(f), u));
}
export async function boReceiptAction(f: FormData) {
  await run(f, EDIT(), (u) => ps.recordBoReceipt(obj(f), u));
}
/** Bought-out receipt from the lines list (user 14-12-2026): "received now" per BO line, added to the qty received to date. */
export async function boReceiptsAction(f: FormData) {
  await run(f, EDIT(), async (u) => {
    const rows = [...f.entries()].filter(([k, v]) => k.startsWith('rcv_') && String(v).trim() !== '').map(([k, v]) => ({ id: Number(k.slice(4)), qty: Number(String(v).replace(/,/g, '')) }));
    return ps.recordBoReceipts(rows, String(f.get('rcvNote') ?? ''), u);
  });
}
export async function makeAnnexureAction(f: FormData) {
  await run(f, EDIT(), (u) => ps.makeAnnexure(obj(f), u));
}
export async function sendAnnexureAction(f: FormData) {
  await run(f, EDIT(), (u) => ps.sendAnnexure(Number(str(f, 'id')), u));
}
export async function createEnquiryAction(f: FormData) {
  await run(f, EDIT(), (u) => ps.createEnquiry(obj(f), u));
}
export async function saveQuoteAction(f: FormData) {
  await run(f, EDIT(), (u) => ps.saveQuote(obj(f), u));
}
export async function closeEnquiryAction(f: FormData) {
  await run(f, EDIT(), (u) => ps.closeEnquiry(Number(str(f, 'id')), u));
}
export async function proposeAltAction(f: FormData) {
  await run(f, EDIT(), (u) => ps.proposeAlternate(obj(f), u));
}
export async function decideAltAction(f: FormData) {
  await run(f, APPROVE(), (u) => ps.decideAlternate(obj(f), str(f, 'decision') === 'approve', u));
}
export async function requestCloseAction(f: FormData) {
  await run(f, EDIT(), (u) => ps.requestClose(obj(f), u));
}
export async function decideCloseAction(f: FormData) {
  await run(f, APPROVE(), (u) => ps.decideClose(obj(f), str(f, 'decision') === 'approve', u));
}
export async function applyAutoCloseAction(f: FormData) {
  await run(f, EDIT(), (u) => ps.applyAutoClose(u));
}
export async function followupAction(f: FormData) {
  await run(f, EDIT(), (u) => ps.addFollowup(obj(f), u));
}
export async function purchaseSettingsAction(f: FormData) {
  await run(f, APPROVE(), (u) => ps.savePurchaseSettings(obj(f), u));
}
export async function syncBoAction(f: FormData) {
  await run(f, EDIT(), async () => `${await ps.syncBoLines()} new bought-out line(s) from the BOMs.`);
}
/** PO placed by mail (Puja 06-12-2026, Aanchal R-PO-138): lines booked on the indent lines they cover, else extra lines. */
export async function mailPoAction(f: FormData) {
  await run(f, EDIT(), async (u) => {
    const { recordMailPoForm } = await import('@/modules/purchase/server/mailPo');
    const msg = await recordMailPoForm(obj(f), { id: u.id, name: u.name });
    revalidatePath('/purchase/mail-po');
    revalidatePath('/purchase');
    return msg;
  });
}
