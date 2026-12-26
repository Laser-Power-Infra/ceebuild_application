'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { toId, write, UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import type { Role } from '@/lib/auth/session';
import { decideByToken, decideQueueItem, sendApprovalLink, submitForApproval } from '@/modules/controls/server/approvalQueue';
import { saveControlSettings, saveMatrixRow } from '@/modules/controls/server/settings';
import { acknowledgeSyncAlert, lockRecord, proposeChange, requestUnlock, withdrawChange } from '@/modules/controls/server/audit';
import { closeOrEscalateFlag, explainFlag, prepareCycleCount, raiseIfOut, recordCount, runLeakageChecks, saveTolerance } from '@/modules/controls/server/leakage';
import { postPendingInput, removePendingInput, savePendingInput } from '@/modules/controls/server/pendingInputs';
import { remindNow } from '@/modules/controls/server/pendingReminder';
import { addFollowUpItem, closeFollowUpItem } from '@/modules/controls/server/followups';
import type { PiAction } from '@/lib/controls/pendingInputs';
// Drawing validation (spec section 2): applies Puja's decision on a client query letter at once.
import '@/modules/drawingValidation/server/register';
import '@/modules/offer/server/registerChange';
import '@/modules/orderExec/server/registerContractReview';
import '@/modules/rm/server/receiptChecks';
import '@/modules/offer/server/registerFollowups';

const SIGNED_IN: Role[] = ['Admin', 'User', 'Production'];
const OFFICE: Role[] = ['Admin', 'User'];
const ADMIN: Role[] = ['Admin'];

const str = (f: FormData, k: string) => String(f.get(k) ?? '');
const obj = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => !k.startsWith('$') && typeof v === 'string'));

/** Page to come back to (same-origin path only), without an old msg / err. */
function backTo(f: FormData, fallback: string) {
  const b = str(f, 'back');
  const path = b.startsWith('/') && !b.startsWith('//') ? b : fallback;
  const u = new URL(path, 'http://x');
  u.searchParams.delete('msg');
  u.searchParams.delete('err');
  return `${u.pathname}${u.search}`;
}

/** Runs a form action through write() (role gate), then reloads the page with ?msg= or ?err=. */
async function run(f: FormData, fallback: string, roles: Role[], fn: (user: AuthUser) => Promise<string | void>) {
  const r = await write(fn, { roles });
  const back = backTo(f, fallback);
  revalidatePath(back.split('?')[0]);
  const q = r.success ? `msg=${encodeURIComponent(r.data || 'Saved.')}` : `err=${encodeURIComponent(r.error)}`;
  redirect(`${back}${back.includes('?') ? '&' : '?'}${q}`);
}

// ---------------------------------------------------------------- approval queue

export async function decideQueueAction(f: FormData) {
  // Puja 25-12-2026: "on behalf of Puja" (Arpan takes her approval and enters it) = recorded in Puja's name, entered by the user.
  await run(f, '/approvals', [...OFFICE, 'Management'], async (u) => {
    if (str(f, 'onBehalf') !== 'PUJA' || /puja/i.test(u.name)) return decideQueueItem(str(f, 'key'), str(f, 'decision') === 'APPROVE', str(f, 'remark'), u);
    const { PUJA_NAME, onBehalfRemark } = await import('@/modules/controls/server/arpanRelay');
    return decideQueueItem(str(f, 'key'), str(f, 'decision') === 'APPROVE', onBehalfRemark(str(f, 'remark'), u.name), { ...u, name: PUJA_NAME });
  });
}

/** Send the one-tap approve / return link to the routed approver on WhatsApp (link shown if it cannot be sent). */
export async function makeLinkAction(f: FormData) {
  await run(f, '/approvals', [...ADMIN, 'Management'], async (u) => sendApprovalLink(str(f, 'key'), u));
}

/** WhatsApp link page (no login): the token is the authority for this one item. */
export async function decideByTokenAction(f: FormData) {
  const token = str(f, 'token');
  let msg: string;
  try {
    msg = `ok:${await decideByToken(token, str(f, 'decision') === 'APPROVE', str(f, 'remark'))}`;
  } catch (e) {
    msg = `err:${e instanceof UserError ? e.message : 'Could not save the decision.'}`;
    if (!(e instanceof UserError)) console.error('[approve link]', e);
  }
  redirect(`/approve/${encodeURIComponent(token)}?r=${encodeURIComponent(msg)}`);
}

/** Register a generic approval by hand (e.g. a PO or payment plan approved outside the app modules). */
export async function submitApprovalAction(f: FormData) {
  await run(f, '/approvals', OFFICE, async (u) => {
    const amount = str(f, 'amount').replace(/,/g, '').trim();
    const n = amount ? Number(amount) : null;
    if (n !== null && !Number.isFinite(n)) throw new UserError('Value: a Rs amount.');
    const r = await submitForApproval({ source: 'manual', approvalType: str(f, 'approvalType') || 'OTHER', title: str(f, 'title').trim(), detail: str(f, 'detail').trim() || null, party: str(f, 'party').trim() || null, amount: n }, u);
    return `Sent to the approval queue (#${r.id}).`;
  });
}

// ---------------------------------------------------------------- matrix and settings

export async function saveMatrixRowAction(f: FormData) {
  await run(f, '/admin/approval-matrix', ADMIN, async (u) => {
    const id = str(f, 'id') ? toId(str(f, 'id'), 'row') : null;
    const data = obj(f);
    if (!f.has('active')) data.active = 'false';
    await saveMatrixRow(id, data, u);
    return id ? 'Row saved.' : 'Row added.';
  });
}

export async function saveControlSettingsAction(f: FormData) {
  await run(f, '/admin/approval-matrix', ADMIN, async (u) => {
    const data: Record<string, unknown> = obj(f);
    for (const k of ['pujaAway', 'escalationWhatsappOn', 'pendingInputWhatsappOn', 'syncAlertWhatsappOn']) if (f.has(`${k}__present`)) data[k] = f.has(k);
    const r = await saveControlSettings(data, u);
    return `Settings saved (${r.changed} change(s)).`;
  });
}

// ---------------------------------------------------------------- audit trail and protection

export async function lockRecordAction(f: FormData) {
  await run(f, '/admin/audit', ADMIN, async (u) => {
    const reason = str(f, 'reason').trim();
    if (reason.length < 3) throw new UserError('Give the lock reason (e.g. "Approved by Puja").');
    await lockRecord(str(f, 'table'), toId(str(f, 'recordId'), 'record'), str(f, 'label') || null, reason, u);
    return 'Record locked.';
  });
}

export async function requestUnlockAction(f: FormData) {
  await run(f, '/admin/audit', SIGNED_IN, async (u) => {
    const r = await requestUnlock(str(f, 'table'), toId(str(f, 'recordId'), 'record'), str(f, 'reason'), u);
    return `Unlock request #${r.id} sent to the approval queue.`;
  });
}

export async function proposeChangeAction(f: FormData) {
  await run(f, '/admin/audit?view=maker-checker', OFFICE, async (u) => {
    const field = str(f, 'field').trim();
    const r = await proposeChange({ kind: str(f, 'kind'), table: str(f, 'table').trim(), recordId: str(f, 'recordId'), label: str(f, 'label'), changes: { [field]: { old: str(f, 'oldValue') || null, new: str(f, 'newValue') } }, reason: str(f, 'reason'), amount: str(f, 'amount') }, u);
    return `Change #${r.id} proposed – a second person approves it in the approval queue.`;
  });
}

export async function withdrawChangeAction(f: FormData) {
  await run(f, '/admin/audit?view=maker-checker', OFFICE, async (u) => {
    await withdrawChange(toId(str(f, 'id')), u);
    return 'Withdrawn.';
  });
}

export async function ackSyncAlertAction(f: FormData) {
  await run(f, '/admin/audit?view=alerts', OFFICE, async (u) => {
    await acknowledgeSyncAlert(toId(str(f, 'id')), u);
    return 'Acknowledged.';
  });
}

// ---------------------------------------------------------------- leakage

export async function saveToleranceAction(f: FormData) {
  await run(f, '/admin/leakage', ADMIN, async (u) => {
    const data = obj(f);
    data.confirmed = f.has('confirmed') ? 'true' : 'false';
    data.active = f.has('active') ? 'true' : 'false';
    await saveTolerance(str(f, 'code'), data, u);
    return 'Tolerance saved.';
  });
}

export async function runLeakageChecksAction(f: FormData) {
  await run(f, '/admin/leakage', ADMIN, async (u) => {
    const r = await runLeakageChecks(u.name);
    return r.map((x) => `${x.check}: ${x.checked} checked, ${x.flagged} flagged${x.error ? ` (error: ${x.error})` : ''}`).join('; ');
  });
}

export async function manualReadingAction(f: FormData) {
  await run(f, '/admin/leakage', OFFICE, async (u) => {
    const r = await raiseIfOut({ checkCode: str(f, 'checkCode'), actual: Number(str(f, 'actual')), expected: Number(str(f, 'expected')), refLabel: str(f, 'refLabel') || null, partyName: str(f, 'partyName') || null, detail: str(f, 'detail') || null, source: 'MANUAL' }, u.name);
    return r.flagged ? `Flagged: ${r.text}` : `Within tolerance: ${r.text}`;
  });
}

export async function explainFlagAction(f: FormData) {
  await run(f, '/admin/leakage', SIGNED_IN, async (u) => {
    await explainFlag(toId(str(f, 'id')), str(f, 'reason'), u);
    return 'Reason saved.';
  });
}

export async function closeFlagAction(f: FormData) {
  await run(f, '/admin/leakage', ADMIN, async (u) => {
    const a = str(f, 'decision') === 'ESCALATE' ? 'ESCALATE' : 'CLOSE';
    await closeOrEscalateFlag(toId(str(f, 'id')), a, str(f, 'remark'), u);
    return a === 'CLOSE' ? 'Flag closed.' : 'Flag escalated.';
  });
}

export async function prepareCycleCountAction(f: FormData) {
  await run(f, '/admin/leakage', OFFICE, async (u) => {
    const r = await prepareCycleCount(str(f, 'month'), u);
    return r.existing ? `Already prepared (${r.existing} items).` : `${r.created} random items picked for counting.`;
  });
}

export async function recordCountAction(f: FormData) {
  await run(f, '/admin/leakage', SIGNED_IN, async (u) => {
    const r = await recordCount(toId(str(f, 'id')), str(f, 'counted'), str(f, 'remark'), u);
    return r.flagged ? `Count saved – difference flagged.` : 'Count saved – matches.';
  });
}

// ---------------------------------------------------------------- pending inputs

export async function savePendingInputAction(f: FormData) {
  await run(f, '/home/pending-inputs', ADMIN, async (u) => {
    const id = str(f, 'id') ? toId(str(f, 'id')) : null;
    await savePendingInput(id, obj(f), u);
    return id ? 'Line saved.' : 'Line added.';
  });
}

export async function removePendingInputAction(f: FormData) {
  await run(f, '/home/pending-inputs', ADMIN, async (u) => {
    await removePendingInput(toId(str(f, 'id')), u);
    return 'Line removed.';
  });
}

export async function postPendingInputAction(f: FormData) {
  await run(f, '/home/pending-inputs', SIGNED_IN, async (u) => {
    const action = (['COMMENT', 'ANSWER', 'ACCEPT', 'RETURN'].includes(str(f, 'action')) ? str(f, 'action') : 'COMMENT') as PiAction;
    const file = f.get('file');
    await postPendingInput(toId(str(f, 'id')), action, str(f, 'body'), file instanceof File ? file : null, u, str(f, 'value'));
    return action === 'ACCEPT' ? 'Accepted (linked setting updated where the line has one).' : action === 'RETURN' ? 'Returned to the owner.' : 'Posted.';
  });
}

export async function pendingInputRemindersAction(f: FormData) {
  // r4: consolidated reminder per owner (one owner = "Remind now", none = every due owner).
  await run(f, '/home/pending-inputs', ADMIN, async (u) => remindNow(String(f.get('ownerName') ?? '') || null, u));
}

// ---------------------------------------------------------------- follow-ups

export async function addFollowUpAction(f: FormData) {
  await run(f, '/home', OFFICE, async (u) => {
    await addFollowUpItem(obj(f), u);
    return 'Follow-up added.';
  });
}

export async function closeFollowUpAction(f: FormData) {
  await run(f, '/home', OFFICE, async (u) => {
    await closeFollowUpItem(toId(str(f, 'id')), u);
    return 'Follow-up closed.';
  });
}
