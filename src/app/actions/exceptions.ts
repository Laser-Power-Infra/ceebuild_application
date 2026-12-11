'use server';

import { redirect } from 'next/navigation';
import { UserError, read, toId, write } from '@/lib/actionResult';
import { assertCan } from '@/lib/useCanEdit';
import { rolesWith } from '@/lib/auth/permissions';
import { ADMIN_ROLES, type AuthUser } from '@/lib/auth/server';
import type { Role } from '@/lib/auth/session';
import { storeStagedUpload } from '@/modules/factory/server/photos';
import { decideApprovalRequest } from '@/modules/approvalRequests/server';
import { requestLateEntry } from '@/modules/exceptions/server/lateEntry';
import { saveStoreLotNabl } from '@/modules/exceptions/server/nablStore';
import { orderHolds, requestSupplyRelease } from '@/modules/exceptions/server/supplyHold';
import { saveInterimValue } from '@/modules/exceptions/server/interim';
import { requestRestore, restoreStoreEntry } from '@/modules/exceptions/server/restore';

// Exceptions to clear (management 11-12-2026): plain <form action> server actions, each through write() (role gate),
// then back to the page with ?msg= ("ERR:" = refused).

type Input = Record<string, unknown>;

function backOf(fd: FormData, dflt: string) {
  const b = String(fd.get('_back') ?? dflt);
  return b.startsWith('/') && !b.startsWith('//') ? b : dflt;
}
function inputOf(fd: FormData): Input {
  const o: Input = {};
  for (const [k, v] of fd.entries()) if (typeof v === 'string') o[k] = v;
  return o;
}
async function run(fd: FormData, dflt: string, roles: Role[], fn: (u: AuthUser, i: Input) => Promise<string>) {
  const r = await write((u) => fn(u, inputOf(fd)), { roles });
  const u = new URL(backOf(fd, dflt), 'http://x');
  u.searchParams.set('msg', (r.success ? r.data : `ERR:${r.error}`).slice(0, 600));
  redirect(u.pathname + u.search + u.hash);
}
/** The picked file stored under `prefix` (form field "file"); `required` = refuse without one. */
async function fileOf(fd: FormData, prefix: string, required: boolean): Promise<{ key: string; name: string } | null> {
  const f = fd.get('file');
  if (!f || typeof f === 'string' || !f.size) {
    if (required) throw new UserError('Attach the document (photo or PDF).');
    return null;
  }
  const one = new FormData();
  one.set('file', f);
  const r = await storeStagedUpload(one, prefix);
  if (!r.body.key) throw new UserError(r.body.error ?? 'The file could not be stored.');
  return { key: r.body.key, name: r.body.name ?? f.name };
}

/** Admin: approve / reject a request listed in Exceptions to clear (remark needed to reject). */
export async function decideExceptionForm(fd: FormData) {
  await run(fd, '/home/exceptions', ADMIN_ROLES, async (u, i) => {
    const approve = i.decision === 'APPROVE';
    const r = await decideApprovalRequest(Number(i.requestId), approve, i.remark, u);
    return approve ? `Request #${r.id} approved${'result' in r && r.result ? ` – ${r.result}` : ''}.` : `Request #${r.id} rejected.`;
  });
}

export async function requestLateEntryForm(fd: FormData) {
  await run(fd, '/production/late-entry', rolesWith('production.edit'), async (u, i) => {
    const proof = (await fileOf(fd, 'late-entry', true))!;
    const r = await requestLateEntry(i, proof, u);
    return `Late entry sent to Puja for approval (#${r.id}).`;
  });
}

export async function storeLotNablForm(fd: FormData) {
  await run(fd, '/quality/tc?view=store', [...new Set([...rolesWith('qa.edit'), ...rolesWith('receipt.edit')])], async (u, i) => {
    const file = (await fileOf(fd, 'qa-records', true))!;
    return saveStoreLotNabl(i, file, u);
  });
}

export async function supplyReleaseForm(fd: FormData) {
  const orderId = Number(fd.get('orderId')) || 0;
  await run(fd, `/orders/${orderId}?tab=holds`, rolesWith('drawings.edit'), async (u, i) => {
    const lines = Object.keys(i)
      .filter((k) => k.startsWith('qty_') && String(i[k]).trim() !== '')
      .map((k) => ({ pieceId: Number(k.slice(4)), qty: Number(i[k]) }));
    if (lines.some((l) => !(l.qty > 0))) throw new UserError('Qty released must be above 0.');
    const file = await fileOf(fd, 'supply-confirm', false);
    const r = await requestSupplyRelease(orderId, { ...i, lines }, file, u);
    return `Release sent to HO for approval (#${r.id}).`;
  });
}

export async function interimValueForm(fd: FormData) {
  await run(fd, '/admin/interim-values', ADMIN_ROLES, (u, i) => saveInterimValue(i, u));
}

export async function restoreEntryForm(fd: FormData) {
  await run(fd, '/factory/stock/deleted', ADMIN_ROLES, (u, i) => restoreStoreEntry(Number(i.deleteId), i.reason, u));
}

export async function requestRestoreForm(fd: FormData) {
  await run(fd, '/factory/stock/deleted', rolesWith('stock.edit'), async (u, i) => {
    const r = await requestRestore(Number(i.deleteId), i.reason, u);
    return `Restore asked (#${r.id}) – Admin decides in Exceptions to clear.`;
  });
}

export async function orderHoldsAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return orderHolds(toId(orderId, 'order'));
  });
}
