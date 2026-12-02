'use server';

import { write, toId, UserError } from '@/lib/actionResult';
import { ADMIN_ROLES, EDITOR_ROLES } from '@/lib/auth/server';
import { saveBrandTemplate, saveGrowthSettings } from '@/modules/growth/server/settings';
import { deleteRecord, logFollowup, RECORD_SPECS, saveRecord, scanCredentials, type RecordKind } from '@/modules/growth/server/records';
import { approvePoster, createPosterRequest, markPublished, movePost, runPosterRequest, runPublishQueue, savePost } from '@/modules/growth/server/social';
import { POST_STATUSES, type PostStatus } from '@/lib/growth/social';
import { generateMis, lockMis, saveCommentary, setCommentaryApproval } from '@/modules/management/server/mis';

// Growth tab + management MIS (Puja 01-12-2026, 7D). Editors (Admin / User) keep the registers;
// approvals, settings, integrations and the MIS are Admin only.

const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const kindOf = (k: unknown): RecordKind => {
  if (typeof k !== 'string' || !(k in RECORD_SPECS)) throw new UserError('Unknown register.');
  return k as RecordKind;
};

export async function saveGrowthSettingsAction(input: unknown) {
  return write((u) => saveGrowthSettings(obj(input), u), { roles: ADMIN_ROLES });
}
export async function saveBrandTemplateAction(input: unknown) {
  return write((u) => saveBrandTemplate(obj(input), u), { roles: ADMIN_ROLES });
}

export async function saveGrowthRecordAction(kind: unknown, id: unknown, input: unknown) {
  return write((u) => saveRecord(kindOf(kind), id === null || id === undefined || id === '' ? null : toId(id, 'record'), obj(input), u), { roles: EDITOR_ROLES });
}
export async function deleteGrowthRecordAction(kind: unknown, id: unknown, reason: unknown) {
  return write((u) => deleteRecord(kindOf(kind), toId(id, 'record'), String(reason ?? ''), u), { roles: EDITOR_ROLES });
}

export async function logFollowupAction(kind: unknown, refKey: unknown, step: unknown, channel: unknown, note: unknown) {
  return write((u) => logFollowup(kind === 'DORMANT' ? 'DORMANT' : 'QUOTE', String(refKey ?? ''), Number(step) || 0, String(channel ?? 'CALL'), String(note ?? ''), u), { roles: EDITOR_ROLES });
}

export async function scanCredentialsAction() {
  return write((u) => scanCredentials(u), { roles: EDITOR_ROLES });
}

export async function savePostAction(id: unknown, input: unknown) {
  return write((u) => savePost(id === null || id === undefined || id === '' ? null : toId(id, 'post'), obj(input), u), { roles: EDITOR_ROLES });
}
export async function movePostAction(id: unknown, to: unknown, note: unknown) {
  if (typeof to !== 'string' || !(POST_STATUSES as readonly string[]).includes(to)) return { success: false as const, error: 'Unknown status.' };
  return write((u) => movePost(toId(id, 'post'), to as PostStatus, String(note ?? ''), u), { roles: EDITOR_ROLES });
}
export async function runPublishQueueAction() {
  return write((u) => runPublishQueue(u), { roles: ADMIN_ROLES });
}
export async function markPublishedAction(id: unknown, link: unknown) {
  return write((u) => markPublished(toId(id, 'post'), String(link ?? ''), u), { roles: EDITOR_ROLES });
}

export async function createPosterAction(input: unknown) {
  return write((u) => createPosterRequest(obj(input), u), { roles: EDITOR_ROLES });
}
export async function runPosterAction(id: unknown) {
  return write((u) => runPosterRequest(toId(id, 'poster'), u), { roles: ADMIN_ROLES });
}
export async function approvePosterAction(id: unknown, chosen: unknown) {
  return write((u) => approvePoster(toId(id, 'poster'), Number(chosen), u), { roles: ADMIN_ROLES });
}

// ---- MIS
const month = (m: unknown) => String(m ?? '');
export async function generateMisAction(m: unknown) {
  return write((u) => generateMis(month(m), u), { roles: ADMIN_ROLES });
}
export async function saveMisCommentaryAction(m: unknown, text: unknown) {
  return write((u) => saveCommentary(month(m), String(text ?? ''), u), { roles: ADMIN_ROLES });
}
export async function approveMisCommentaryAction(m: unknown, approve: unknown) {
  return write((u) => setCommentaryApproval(month(m), approve === true, u), { roles: ADMIN_ROLES });
}
export async function lockMisAction(m: unknown) {
  return write((u) => lockMis(month(m), u), { roles: ADMIN_ROLES });
}
