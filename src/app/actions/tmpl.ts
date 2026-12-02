'use server';

import { redirect } from 'next/navigation';
import { write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import type { Role } from '@/lib/auth/session';
import type { AuthUser } from '@/lib/auth/server';
import { saveTmplSettings } from '@/modules/tmpl/server/settings';
import { saveSampleMarker } from '@/modules/tmpl/server/galv';
import { fillReceiptHeats, setReceiptNabl } from '@/modules/tmpl/server/rm';
import { moveStoresIndent, raiseStoresIndent } from '@/modules/tmpl/server/indents';
import { approveAllocationLines } from '@/modules/tmpl/server/openStockLines';
import { emailQcPdf } from '@/modules/tmpl/server/qcEmail';
import { captureWcSnapshot } from '@/modules/tmpl/server/wc';
import { runHourlyEscalation } from '@/modules/tmpl/server/hourlyEscalation';

// UI template partials (WP14, 02-12-2026 r3). Plain <form action> server actions (role gate through write(),
// redirect back with ?msg=) plus two client actions (QC Email PDF, line-wise allocation approval).

type Input = Record<string, unknown>;
const ADMIN: Role[] = ['Admin'];

function backOf(fd: FormData, def: string) {
  const b = String(fd.get('_back') ?? def);
  return b.startsWith('/') && !b.startsWith('//') ? b : def;
}
function inputOf(fd: FormData): Input {
  const o: Input = {};
  for (const [k, v] of fd.entries()) if (typeof v === 'string') o[k] = v;
  return o;
}
async function run(fd: FormData, roles: Role[], def: string, fn: (u: AuthUser, i: Input) => Promise<string | void>) {
  const back = backOf(fd, def);
  const r = await write((user) => fn(user, inputOf(fd)), { roles });
  const msg = r.success ? (r.data || 'Saved.') : `ERR:${r.error}`;
  const u = new URL(back, 'http://x');
  u.searchParams.set('msg', msg.slice(0, 600));
  redirect(u.pathname + u.search);
}
const id = (v: unknown) => Number(v) || 0;

export async function saveTmplSettingsForm(fd: FormData) {
  await run(fd, ADMIN, '/factory/settings', async (u, i) => {
    await saveTmplSettings(i, u);
    return 'Template settings saved.';
  });
}

export async function saveSampleMarkerForm(fd: FormData) {
  await run(fd, rolesWith('galv.edit'), '/factory/galvanising/challans', async (u, i) => {
    await saveSampleMarker(id(i.challanId), i, u);
    return 'Marker dot recorded.';
  });
}

export async function fillReceiptHeatsForm(fd: FormData) {
  await run(fd, rolesWith('receipt.edit'), '/factory/rm-inward?tab=receipts', async (u, i) => {
    const r = await fillReceiptHeats(id(i.receiptId), u);
    return r.length ? `Heat no. filled from the TC: ${r.join('; ')}.` : 'No lot could be matched to a TC heat (fill it by hand or read the TC first).';
  });
}
export async function setReceiptNablForm(fd: FormData) {
  await run(fd, rolesWith('receipt.edit'), '/factory/rm-inward?tab=receipts', async (u, i) => {
    await setReceiptNabl(id(i.receiptId), i, u);
    return 'Open-market / NABL TC saved.';
  });
}

export async function raiseStoresIndentForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), '/factory/stores?tab=indents', async (u, i) => `Stores indent ${await raiseStoresIndent(i, u)} raised.`);
}
export async function moveStoresIndentForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), '/factory/stores?tab=indents', async (u, i) => moveStoresIndent(id(i.indentId), i, u));
}

export async function captureWcSnapshotForm(fd: FormData) {
  await run(fd, ADMIN, '/management', async (u) => {
    const r = await captureWcSnapshot(u.name);
    return r.stored ? `Snapshot stored for ${r.month}.` : r.reason;
  });
}

export async function runHourlyEscalationForm(fd: FormData) {
  await run(fd, ADMIN, '/factory/settings', async () => {
    const r = await runHourlyEscalation();
    if (!r.checked) return r.reason;
    const fresh = r.alerts.filter((a) => !a.duplicate);
    return fresh.length ? `${fresh.length} escalation(s): ${fresh.map((a) => `${a.level} ${a.hourSlot}:00 ${a.sent ? 'sent' : 'would send'}`).join(', ')}.` : 'No new escalation now.';
  });
}

/** SAT-04 "Email PDF" (client action). */
export async function qcEmailPdfAction(input: { orderId: number; to?: string }) {
  return write((u) => emailQcPdf(Number(input?.orderId) || 0, { to: input?.to ?? '' }, u), { roles: rolesWith('production.edit') });
}

/** SAT-05 line-wise approval (client action, Admin). */
export async function approveAllocationLinesAction(input: { requestId: number; ids: number[]; remark?: string }) {
  return write((u) => approveAllocationLines(Number(input?.requestId) || 0, Array.isArray(input?.ids) ? input.ids : [], input?.remark ?? '', u), { roles: ADMIN });
}
