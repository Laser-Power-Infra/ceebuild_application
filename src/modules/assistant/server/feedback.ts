import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { cleanFileName, putObject, s3Configured } from '@/lib/s3';
import type { AuthUser } from '@/lib/auth/server';
import {
  ADMIN_QUEUE,
  BACKLOG,
  autoTitle,
  canMove,
  feedbackText,
  findDuplicates,
  isFeedbackType,
  isPriority,
  moduleOfPage,
  moveProblem,
  notifyText,
  proposePriority,
  FEEDBACK_STATUSES,
  type FeedbackStatus,
} from '@/lib/assistant/feedback';
import { adminUserIds, contextFor, editLog, getAssistantSettings, notify } from './common';

/**
 * Developer feedback via Ask Ceebuild (spec 7D): any signed-in user reports a bug / change / new feature
 * (text, voice dictation, screenshot). Structured + duplicate check + proposed priority -> Admin queue
 * (approve / reject with reason / merge / ask detail) -> Minmoy's backlog (accepted, in progress, in test,
 * released) -> release notes. The reporter (and merged reporters) are notified in-app at every step.
 */

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export interface FeedbackView {
  id: number;
  type: string;
  title: string;
  page: string | null;
  module: string | null;
  steps: string | null;
  expected: string | null;
  actual: string | null;
  description: string | null;
  hasScreenshot: boolean;
  userName: string | null;
  role: string | null;
  dept: string | null;
  similar: { id: number; score: number; title: string }[];
  duplicateOfId: number | null;
  proposedPriority: string | null;
  priority: string | null;
  targetDate: string | null;
  status: string;
  adminRemark: string | null;
  decidedByName: string | null;
  releaseNote: string | null;
  releasedAt: string | null;
  createdAt: string;
  events: { toStatus: string; note: string | null; byName: string | null; at: string }[];
}

type Row = Awaited<ReturnType<typeof prisma.feedbackItem.findMany<{ include: { events: true } }>>>[number];
function view(r: Row): FeedbackView {
  return {
    id: r.id,
    type: r.type,
    title: r.title,
    page: r.page,
    module: r.module,
    steps: r.steps,
    expected: r.expected,
    actual: r.actual,
    description: r.description,
    hasScreenshot: !!r.screenshotKey,
    userName: r.userName,
    role: r.role,
    dept: r.dept,
    similar: (Array.isArray(r.similar) ? r.similar : []) as FeedbackView['similar'],
    duplicateOfId: r.duplicateOfId,
    proposedPriority: r.proposedPriority,
    priority: r.priority,
    targetDate: r.targetDate ? r.targetDate.toISOString().slice(0, 10) : null,
    status: r.status,
    adminRemark: r.adminRemark,
    decidedByName: r.decidedByName,
    releaseNote: r.releaseNote,
    releasedAt: r.releasedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    events: r.events.map((e) => ({ toStatus: e.toStatus, note: e.note, byName: e.byName, at: e.createdAt.toISOString() })),
  };
}

export async function submitFeedback(user: AuthUser, form: FormData) {
  const ctx = await contextFor(user);
  const type = String(form.get('type') ?? '');
  if (!isFeedbackType(type)) throw new UserError('Choose bug, change or new feature.');
  const description = str(form.get('description'), 4000);
  const steps = str(form.get('steps'), 2000);
  const expected = str(form.get('expected'), 1000);
  const actual = str(form.get('actual'), 1000);
  const page = str(form.get('page'), 300);
  if ((description + steps + actual).length < 10) throw new UserError('Describe the problem or idea (10+ characters).');
  const title = str(form.get('title'), 200) || autoTitle(type, description || actual || steps);

  let screenshotKey: string | null = null;
  let screenshotName: string | null = null;
  const file = form.get('screenshot');
  if (file instanceof File && file.size) {
    if (!/^image\//.test(file.type)) throw new UserError('Screenshot must be an image.');
    const s = await getAssistantSettings();
    if (file.size > s.uploadMaxMb * 1024 * 1024) throw new UserError(`Screenshot is larger than ${s.uploadMaxMb} MB.`);
    if (!s3Configured) throw new UserError('File storage (S3) is not configured – send without the screenshot.');
    screenshotKey = `feedback/${Date.now()}_${cleanFileName(file.name || 'screenshot.png')}`;
    screenshotName = file.name || 'screenshot.png';
    await putObject(screenshotKey, Buffer.from(await file.arrayBuffer()), file.type);
  }

  const s = await getAssistantSettings();
  const open = await prisma.feedbackItem.findMany({
    where: { deletedAt: null, status: { notIn: ['REJECTED', 'MERGED', 'RELEASED'] } },
    select: { id: true, title: true, description: true, actual: true, page: true },
    orderBy: { id: 'desc' },
    take: 500,
  });
  const similar = findDuplicates({ title, description, actual, page }, open, s.dupThreshold);
  const proposed = proposePriority(type, feedbackText({ title, description, actual }) + ' ' + steps, similar.length);

  const item = await prisma.$transaction(async (tx) => {
    const r = await tx.feedbackItem.create({
      data: {
        type,
        title,
        page: page || null,
        module: moduleOfPage(page),
        steps: steps || null,
        expected: expected || null,
        actual: actual || null,
        description: description || null,
        screenshotKey,
        screenshotName,
        userId: user.id,
        userName: user.name,
        role: user.role,
        dept: ctx.dept,
        similar,
        proposedPriority: proposed,
      },
    });
    await tx.feedbackEvent.create({ data: { feedbackId: r.id, fromStatus: null, toStatus: 'SUBMITTED', note: similar.length ? `Possible duplicate of #${similar.map((x) => x.id).join(', #')}` : null, byName: user.name } });
    await editLog(tx, user, 'feedback_items', r.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ type, title, page, proposed }));
    await notify(tx, await adminUserIds(), { kind: 'FEEDBACK', title: `New ${type.toLowerCase()} report #${r.id}: ${title}`, body: `From ${user.name} (${user.role}), proposed priority ${proposed}.`, link: '/admin/assistant?tab=feedback' });
    return r;
  });
  return { id: item.id, similar, proposedPriority: proposed };
}

/** Reporter adds the detail Admin asked for: back to the Admin queue. */
export async function addFeedbackDetail(user: AuthUser, id: number, detail: unknown) {
  const text = str(detail, 3000);
  if (text.length < 3) throw new UserError('Write the detail.');
  const r = await prisma.feedbackItem.findUnique({ where: { id } });
  if (!r || r.deletedAt || r.userId !== user.id) throw new UserError('Report not found.');
  if (r.status !== 'NEEDS_DETAIL') throw new UserError('Admin has not asked for more detail on this report.');
  await prisma.$transaction(async (tx) => {
    const description = `${r.description ?? ''}\n\n[Detail ${new Date().toISOString().slice(0, 10)}] ${text}`.trim();
    await tx.feedbackItem.update({ where: { id }, data: { description, status: 'SUBMITTED', updatedAt: new Date() } });
    await tx.feedbackEvent.create({ data: { feedbackId: id, fromStatus: 'NEEDS_DETAIL', toStatus: 'SUBMITTED', note: text, byName: user.name } });
    await editLog(tx, user, 'feedback_items', id, 'description', r.description, description);
    await notify(tx, await adminUserIds(), { kind: 'FEEDBACK', title: `Detail added to #${id}: ${r.title}`, body: text, link: '/admin/assistant?tab=feedback' });
  });
  return { ok: true };
}

/**
 * Admin / backlog move. Admin queue: ACCEPTED (priority, target date) / REJECTED (reason) / MERGED
 * (into another item) / NEEDS_DETAIL (question to the user). Backlog: IN_PROGRESS / IN_TEST / RELEASED
 * (release note). Reporter + reporters of merged items are notified.
 */
export async function moveFeedback(user: AuthUser, id: number, input: Record<string, unknown>) {
  const to = String(input.to ?? '') as FeedbackStatus;
  if (!(FEEDBACK_STATUSES as readonly string[]).includes(to)) throw new UserError('Unknown status.');
  const r = await prisma.feedbackItem.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Report not found.');
  if (!canMove(r.status, to)) throw new UserError(`Cannot move from ${r.status} to ${to}.`);
  const note = str(input.note, 2000);
  const mergeInto = input.mergeInto ? Number(input.mergeInto) : null;
  const priority = input.priority ? String(input.priority) : null;
  const problem = moveProblem(to, { note, mergeInto, priority });
  if (problem) throw new UserError(problem);
  if (to === 'MERGED') {
    const target = await prisma.feedbackItem.findUnique({ where: { id: mergeInto! } });
    if (!target || target.deletedAt || target.id === id || ['REJECTED', 'MERGED'].includes(target.status)) throw new UserError('Choose an open item to merge into.');
  }
  const targetDate = typeof input.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.targetDate) ? new Date(`${input.targetDate}T00:00:00Z`) : undefined;

  await prisma.$transaction(async (tx) => {
    const data = {
      status: to,
      updatedAt: new Date(),
      ...(ADMIN_QUEUE.includes(r.status as FeedbackStatus) ? { decidedByName: user.name, decidedAt: new Date() } : {}),
      ...(to === 'REJECTED' || to === 'NEEDS_DETAIL' || to === 'MERGED' ? { adminRemark: note || null } : {}),
      ...(to === 'MERGED' ? { duplicateOfId: mergeInto } : {}),
      ...(to === 'ACCEPTED' ? { priority: isPriority(priority) ? priority : (r.priority ?? r.proposedPriority), ...(targetDate ? { targetDate } : {}) } : {}),
      ...(to === 'RELEASED' ? { releasedAt: new Date(), releaseNote: note || r.releaseNote || r.title } : {}),
    };
    await tx.feedbackItem.update({ where: { id }, data });
    await tx.feedbackEvent.create({ data: { feedbackId: id, fromStatus: r.status, toStatus: to, note: note || null, byName: user.name } });
    await editLog(tx, user, 'feedback_items', id, 'status', r.status, to);
    if (note) await editLog(tx, user, 'feedback_items', id, to === 'RELEASED' ? 'release_note' : 'admin_remark', null, note);

    // Reporter + reporters of items merged into this one.
    const merged = await tx.feedbackItem.findMany({ where: { duplicateOfId: id, deletedAt: null }, select: { userId: true } });
    const n = notifyText(to, id, r.title, to === 'MERGED' ? `same as #${mergeInto}${note ? `; ${note}` : ''}` : note);
    await notify(tx, [r.userId, ...(to === 'MERGED' ? [] : merged.map((m) => m.userId))], { kind: 'FEEDBACK', title: n.title, body: n.body, link: to === 'RELEASED' ? '/assistant/whats-new' : null });
  });
  return { id, status: to };
}

/** Admin: priority / target date / release note text on a backlog item. */
export async function updateBacklogItem(user: AuthUser, id: number, input: Record<string, unknown>) {
  const r = await prisma.feedbackItem.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Report not found.');
  const data: { priority?: string; targetDate?: Date | null; releaseNote?: string | null } = {};
  if (input.priority !== undefined) {
    if (!isPriority(input.priority)) throw new UserError('Priority is HIGH, MEDIUM or LOW.');
    data.priority = input.priority;
  }
  if (input.targetDate !== undefined) data.targetDate = typeof input.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.targetDate) ? new Date(`${input.targetDate}T00:00:00Z`) : null;
  if (input.releaseNote !== undefined) data.releaseNote = str(input.releaseNote, 2000) || null;
  await prisma.$transaction(async (tx) => {
    await tx.feedbackItem.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
    for (const [k, v] of Object.entries(data)) {
      const old = (r as Record<string, unknown>)[k];
      await editLog(tx, user, 'feedback_items', id, k, old instanceof Date ? old.toISOString().slice(0, 10) : old == null ? null : String(old), v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? null : String(v));
    }
  });
  return { ok: true };
}

/** Soft delete (Admin, e.g. spam / test entries). */
export async function deleteFeedback(user: AuthUser, id: number) {
  const r = await prisma.feedbackItem.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Report not found.');
  await prisma.feedbackItem.update({ where: { id }, data: { deletedAt: new Date() } });
  await editLog(prisma, user, 'feedback_items', id, 'deleted_at', null, new Date().toISOString());
  return { ok: true };
}

export async function listFeedback(filter: { scope: 'queue' | 'backlog' | 'mine' | 'all'; userId?: number }): Promise<FeedbackView[]> {
  const status = filter.scope === 'queue' ? { in: ADMIN_QUEUE } : filter.scope === 'backlog' ? { in: BACKLOG } : undefined;
  const rows = await prisma.feedbackItem.findMany({
    where: { deletedAt: null, ...(status ? { status } : {}), ...(filter.scope === 'mine' ? { userId: filter.userId ?? -1 } : {}) },
    include: { events: { orderBy: { id: 'asc' } } },
    orderBy: filter.scope === 'backlog' ? [{ status: 'asc' }, { priority: 'asc' }, { targetDate: { sort: 'asc', nulls: 'last' } }] : [{ id: 'desc' }],
    take: 300,
  });
  return rows.map(view);
}

/** Released items (What's new / release notes), newest first. */
export async function releaseNotes() {
  const rows = await prisma.feedbackItem.findMany({ where: { deletedAt: null, status: 'RELEASED' }, orderBy: { releasedAt: 'desc' }, take: 200 });
  return rows.map((r) => ({ id: r.id, type: r.type, title: r.title, module: r.module, note: r.releaseNote ?? r.title, releasedAt: r.releasedAt?.toISOString() ?? null, reportedBy: r.userName }));
}

/** Screenshot S3 key for Admin viewing (route checks the role). */
export async function feedbackScreenshotKey(id: number) {
  const r = await prisma.feedbackItem.findUnique({ where: { id }, select: { screenshotKey: true, screenshotName: true, userId: true } });
  return r;
}
