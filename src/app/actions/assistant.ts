'use server';

import { write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import type { Role } from '@/lib/auth/session';
import { askAdmin, attachFile, chatTurn, discardAttachment, loadConversation, markNotificationsRead, mentionSuggestions, myNotifications, openDoc, storeAttachment } from '@/modules/assistant/server/chat';
import { addFeedbackDetail, deleteFeedback, listFeedback, moveFeedback, releaseNotes, submitFeedback, updateBacklogItem } from '@/modules/assistant/server/feedback';
import { answerQueue, faqSuggestions, listFaq, listQueue, listSettings, listUserProfiles, saveFaq, setUserProfile, updateSetting, usageReport } from '@/modules/assistant/server/admin';

// Ask Ceebuild (spec 7D, 02-12-2026). Every signed-in role may use the assistant (Viewer included: it
// only reads; feedback / Ask admin / attachments are the user's own records). Admin decides the rest.
const SIGNED_IN: Role[] = ['Admin', 'User', 'Viewer', 'Production'];
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export async function assistantChatAction(input: unknown) {
  return write((u) => chatTurn(u, obj(input)), { roles: SIGNED_IN, fallback: 'The assistant could not answer' });
}
export async function assistantOpenDocAction(input: unknown) {
  return write((u) => openDoc(u, obj(input)), { roles: SIGNED_IN });
}
export async function assistantLoadAction(conversationId: unknown) {
  return write((u) => loadConversation(u, conversationId), { roles: SIGNED_IN, fallback: 'Failed to load' });
}
export async function assistantAskAdminAction(input: unknown) {
  return write((u) => askAdmin(u, obj(input)), { roles: SIGNED_IN });
}
export async function assistantNotificationsAction() {
  return write((u) => myNotifications(u), { roles: SIGNED_IN, fallback: 'Failed to load' });
}
export async function assistantMarkReadAction() {
  return write((u) => markNotificationsRead(u), { roles: SIGNED_IN });
}
export async function assistantAttachAction(form: FormData) {
  return write((u) => attachFile(u, form), { roles: SIGNED_IN, fallback: 'Upload failed' });
}
export async function assistantStoreAttachmentAction(input: unknown) {
  return write((u) => storeAttachment(u, obj(input)), { roles: SIGNED_IN });
}
export async function assistantDiscardAttachmentAction(id: unknown) {
  return write((u) => discardAttachment(u, id), { roles: SIGNED_IN });
}

// ---- Developer feedback
export async function feedbackSubmitAction(form: FormData) {
  return write((u) => submitFeedback(u, form), { roles: SIGNED_IN, fallback: 'Could not send the report' });
}
export async function feedbackMineAction() {
  return write((u) => listFeedback({ scope: 'mine', userId: u.id }), { roles: SIGNED_IN, fallback: 'Failed to load' });
}
export async function feedbackAddDetailAction(id: unknown, detail: unknown) {
  return write((u) => addFeedbackDetail(u, toId(id, 'report'), detail), { roles: SIGNED_IN });
}
export async function feedbackListAction(scope: unknown) {
  const s = scope === 'backlog' || scope === 'all' ? scope : 'queue';
  return write(() => listFeedback({ scope: s }), { roles: ADMIN_ROLES, fallback: 'Failed to load' });
}
export async function feedbackMoveAction(id: unknown, input: unknown) {
  return write((u) => moveFeedback(u, toId(id, 'report'), obj(input)), { roles: ADMIN_ROLES });
}
export async function feedbackUpdateAction(id: unknown, input: unknown) {
  return write((u) => updateBacklogItem(u, toId(id, 'report'), obj(input)), { roles: ADMIN_ROLES });
}
export async function feedbackDeleteAction(id: unknown) {
  return write((u) => deleteFeedback(u, toId(id, 'report')), { roles: ADMIN_ROLES });
}
export async function releaseNotesAction() {
  return write(() => releaseNotes(), { roles: SIGNED_IN, fallback: 'Failed to load' });
}

// ---- Admin: Ask-admin queue, FAQ, users, settings, usage
export async function assistantQueueAction(status: unknown) {
  return write(() => listQueue(typeof status === 'string' ? status : 'OPEN'), { roles: ADMIN_ROLES, fallback: 'Failed to load' });
}
export async function assistantAnswerQueueAction(id: unknown, input: unknown) {
  return write((u) => answerQueue(u, toId(id, 'question'), obj(input)), { roles: ADMIN_ROLES });
}
export async function assistantFaqSuggestionsAction() {
  return write(() => faqSuggestions(), { roles: ADMIN_ROLES, fallback: 'Failed to load' });
}
export async function assistantFaqListAction() {
  return write(() => listFaq(), { roles: ADMIN_ROLES, fallback: 'Failed to load' });
}
export async function assistantFaqSaveAction(input: unknown) {
  return write((u) => saveFaq(u, obj(input)), { roles: ADMIN_ROLES });
}
export async function assistantUsersAction() {
  return write(() => listUserProfiles(), { roles: ADMIN_ROLES, fallback: 'Failed to load' });
}
export async function assistantSetUserAction(userId: unknown, input: unknown) {
  return write((u) => setUserProfile(u, toId(userId, 'user'), obj(input)), { roles: ADMIN_ROLES });
}
export async function assistantSettingsAction() {
  return write(() => listSettings(), { roles: ADMIN_ROLES, fallback: 'Failed to load' });
}
export async function assistantUpdateSettingAction(key: unknown, value: unknown) {
  return write((u) => updateSetting(u, key, value), { roles: ADMIN_ROLES });
}
export async function assistantUsageAction(days: unknown) {
  return write(() => usageReport(Number(days) || 30), { roles: ADMIN_ROLES, fallback: 'Failed to load' });
}
/** @record suggestions while typing in Ask Ceebuild (read-only). */
export async function assistantMentionSuggestAction(input: unknown) {
  return write((u) => mentionSuggestions(u, obj(input)), { roles: SIGNED_IN });
}
