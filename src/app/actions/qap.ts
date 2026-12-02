'use server';

import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import {
  addCheckpointFile,
  removeCheckpointFile,
  uploadQapRevisionCopy,
  approveQap,
  createQapRevision,
  generateQap,
  getOrderQap,
  markQapSent,
  recordQapComments,
  saveQapOverrides,
  setQapClientFormat,
  updateQapCheckpoint,
} from '@/modules/qap/server/service';
import { DEFAULT_TEMPLATE_ID, saveTemplateVersion } from '@/modules/qap/server/template';

const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const admin = { roles: ADMIN_ROLES };

export async function getOrderQapAction(orderId: unknown) {
  return read(() => getOrderQap(toId(orderId, 'order')));
}

export async function generateQapAction(orderId: unknown) {
  return write((user) => generateQap(toId(orderId, 'order'), user), admin);
}

export async function markQapSentAction(orderId: unknown, input: unknown) {
  const i = obj(input);
  return write((user) => markQapSent(toId(orderId, 'order'), { date: i.date, to: i.to }, user), admin);
}

export async function recordQapCommentsAction(orderId: unknown, input: unknown) {
  const i = obj(input);
  return write((user) => recordQapComments(toId(orderId, 'order'), { date: i.date, comments: i.comments }, user), admin);
}

export async function createQapRevisionAction(orderId: unknown, note: unknown) {
  return write((user) => createQapRevision(toId(orderId, 'order'), note, user), admin);
}

export async function approveQapAction(orderId: unknown, date: unknown) {
  return write((user) => approveQap(toId(orderId, 'order'), date, user), admin);
}

export async function saveQapOverridesAction(orderId: unknown, edited: unknown) {
  return write((user) => saveQapOverrides(toId(orderId, 'order'), edited, user), admin);
}

export async function setQapClientFormatAction(orderId: unknown, flag: unknown, note: unknown) {
  return write((user) => setQapClientFormat(toId(orderId, 'order'), flag, note, user), admin);
}

export async function updateQapCheckpointAction(checkpointId: unknown, input: unknown) {
  return write((user) => updateQapCheckpoint(toId(checkpointId, 'checkpoint'), obj(input), user), admin);
}

/** Admin: edited stage-library wording becomes a new template version (existing QAPs keep theirs). */
export async function saveQapTemplateAction(body: unknown, note: unknown) {
  return write((user) => saveTemplateVersion(DEFAULT_TEMPLATE_ID, body, String(note ?? ''), user), admin);
}

/** QA: record file(s) on a hold / witness point (S3 key from /api/qa/upload). */
export async function addQapCheckpointFileAction(checkpointId: unknown, input: unknown) {
  const i = obj(input);
  return write((user) => addCheckpointFile(toId(checkpointId, 'checkpoint'), { key: i.key, name: i.name }, user), { roles: rolesWith('qa.edit') });
}

export async function removeQapCheckpointFileAction(checkpointId: unknown, key: unknown) {
  return write((user) => removeCheckpointFile(toId(checkpointId, 'checkpoint'), key, user), admin);
}

/** Admin: signed / stamped copy or client-approved copy of a revision. */
export async function uploadQapRevisionCopyAction(orderId: unknown, input: unknown) {
  const i = obj(input);
  return write((user) => uploadQapRevisionCopy(toId(orderId, 'order'), { rev: i.rev, kind: i.kind, key: i.key, name: i.name, date: i.date, approvalRef: i.approvalRef }, user), admin);
}
