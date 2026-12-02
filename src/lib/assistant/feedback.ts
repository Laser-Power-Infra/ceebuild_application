/**
 * Developer feedback through Ask Ceebuild (spec 7D, 02-12-2026): structure, duplicate check, proposed
 * priority and the status flow admin queue -> Minmoy's backlog -> release. Pure (tested).
 */
import { tokenize } from './search';

export const FEEDBACK_TYPES = ['BUG', 'CHANGE', 'FEATURE'] as const;
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];
export const FEEDBACK_TYPE_LABEL: Record<FeedbackType, string> = { BUG: 'Bug', CHANGE: 'Change', FEATURE: 'New feature' };
export const isFeedbackType = (v: unknown): v is FeedbackType => typeof v === 'string' && (FEEDBACK_TYPES as readonly string[]).includes(v);

export const PRIORITIES = ['HIGH', 'MEDIUM', 'LOW'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const isPriority = (v: unknown): v is Priority => typeof v === 'string' && (PRIORITIES as readonly string[]).includes(v);

/** Admin queue: SUBMITTED / NEEDS_DETAIL. Backlog: ACCEPTED -> IN_PROGRESS -> IN_TEST -> RELEASED. */
export const FEEDBACK_STATUSES = ['SUBMITTED', 'NEEDS_DETAIL', 'REJECTED', 'MERGED', 'ACCEPTED', 'IN_PROGRESS', 'IN_TEST', 'RELEASED'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];
export const STATUS_LABEL: Record<FeedbackStatus, string> = {
  SUBMITTED: 'Waiting for Admin',
  NEEDS_DETAIL: 'More detail asked',
  REJECTED: 'Rejected',
  MERGED: 'Merged (duplicate)',
  ACCEPTED: 'Accepted',
  IN_PROGRESS: 'In progress',
  IN_TEST: 'In test',
  RELEASED: 'Released',
};
export const ADMIN_QUEUE: FeedbackStatus[] = ['SUBMITTED', 'NEEDS_DETAIL'];
export const BACKLOG: FeedbackStatus[] = ['ACCEPTED', 'IN_PROGRESS', 'IN_TEST', 'RELEASED'];

const NEXT: Record<FeedbackStatus, FeedbackStatus[]> = {
  SUBMITTED: ['ACCEPTED', 'REJECTED', 'MERGED', 'NEEDS_DETAIL'],
  NEEDS_DETAIL: ['SUBMITTED', 'ACCEPTED', 'REJECTED', 'MERGED'],
  ACCEPTED: ['IN_PROGRESS', 'REJECTED'],
  IN_PROGRESS: ['IN_TEST', 'ACCEPTED', 'REJECTED'],
  IN_TEST: ['RELEASED', 'IN_PROGRESS'],
  RELEASED: [],
  REJECTED: [],
  MERGED: [],
};
export const canMove = (from: string, to: string): boolean => (NEXT[from as FeedbackStatus] ?? []).includes(to as FeedbackStatus);

/** What a move needs: reject = reason, merge = target item, ask detail = the question, accept = priority. */
export function moveProblem(to: FeedbackStatus, input: { note?: string; mergeInto?: number | null; priority?: string | null }): string | null {
  const note = (input.note ?? '').trim();
  if (to === 'REJECTED' && note.length < 3) return 'Give the reason for the rejection.';
  if (to === 'NEEDS_DETAIL' && note.length < 3) return 'Write what detail the user should add.';
  if (to === 'MERGED' && !(input.mergeInto && input.mergeInto > 0)) return 'Choose the item to merge into.';
  if (to === 'ACCEPTED' && input.priority != null && !isPriority(input.priority)) return 'Choose the priority.';
  return null;
}

/** Module of a page path, for the monthly summary by module. */
export function moduleOfPage(page: string | null | undefined): string {
  const p = (page ?? '').split('?')[0];
  const seg = p.split('/').filter(Boolean);
  if (!seg.length) return 'quotation';
  if (seg[0] === 'admin' || seg[0] === 'planning' || seg[0] === 'production' || seg[0] === 'execution' || seg[0] === 'finance') return seg.slice(0, 2).join('/');
  return seg[0];
}

const SHORT = new Set(['the', 'and', 'for', 'not', 'are', 'was', 'with', 'this', 'that', 'when', 'from', 'have', 'has', 'but', 'its', 'page', 'should', 'would', 'can', 'please']);
export function feedbackWords(text: string): Set<string> {
  return new Set(tokenize(text).filter((w) => w.length >= 3 && !SHORT.has(w)));
}

/** Word-set similarity 0..1 (Jaccard), used for the duplicate check. */
export function similarity(a: string, b: string): number {
  const A = feedbackWords(a);
  const B = feedbackWords(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

export interface FeedbackText {
  title: string;
  description?: string | null;
  actual?: string | null;
  page?: string | null;
}
export const feedbackText = (f: FeedbackText) => [f.title, f.description, f.actual].filter(Boolean).join(' ');

/** Open items similar to a new report (same page counts a little extra), best first. */
export function findDuplicates<T extends FeedbackText & { id: number }>(item: FeedbackText, open: T[], threshold: number): { id: number; score: number; title: string }[] {
  return open
    .map((o) => {
      let s = similarity(feedbackText(item), feedbackText(o));
      if (s > 0 && item.page && o.page && moduleOfPage(item.page) === moduleOfPage(o.page)) s = Math.min(1, s + 0.1);
      return { id: o.id, score: Math.round(s * 100) / 100, title: o.title };
    })
    .filter((d) => d.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

const URGENT = /\b(cannot|can't|cant|unable|crash|crashes|error|wrong|blocked|stuck|lost|missing|not saving|not working|fails?|failed|money|invoice|dispatch|payment|data loss)\b/i;

/** Proposed priority (Admin decides): urgent bug words = HIGH; repeats raise changes / features one step. */
export function proposePriority(type: FeedbackType, text: string, duplicates: number): Priority {
  if (type === 'BUG') return URGENT.test(text) ? 'HIGH' : 'MEDIUM';
  if (type === 'CHANGE') return duplicates >= 1 ? 'MEDIUM' : 'LOW';
  return duplicates >= 2 ? 'MEDIUM' : 'LOW';
}

/** Title from the text when the user left it empty (first sentence, max 80 chars). */
export function autoTitle(type: FeedbackType, text: string): string {
  const first = text.trim().split(/[.!?]\s|\n/)[0]?.trim() ?? '';
  const t = first.length > 80 ? `${first.slice(0, 77)}…` : first;
  return t || `${FEEDBACK_TYPE_LABEL[type]} report`;
}

/** Message to the reporter for a status change. */
export function notifyText(to: FeedbackStatus, id: number, title: string, note?: string | null): { title: string; body: string } {
  const head = `#${id} ${title}`;
  const n = note?.trim() ? ` – ${note.trim()}` : '';
  switch (to) {
    case 'ACCEPTED':
      return { title: `Accepted: ${head}`, body: `Your request is in the development backlog${n}.` };
    case 'REJECTED':
      return { title: `Not taken up: ${head}`, body: `Reason${n || ': –'}` };
    case 'MERGED':
      return { title: `Merged: ${head}`, body: `Same as an earlier request${n}; you will be told when that one moves.` };
    case 'NEEDS_DETAIL':
      return { title: `More detail needed: ${head}`, body: `Admin asks${n}. Open Ask Ceebuild › My reports to add it.` };
    case 'IN_PROGRESS':
      return { title: `In progress: ${head}`, body: `Development has started${n}.` };
    case 'IN_TEST':
      return { title: `In test: ${head}`, body: `Being tested${n}.` };
    case 'RELEASED':
      return { title: `Released: ${head}`, body: `Now live${n}. See What's new.` };
    default:
      return { title: `Updated: ${head}`, body: n.replace(/^ – /, '') };
  }
}
