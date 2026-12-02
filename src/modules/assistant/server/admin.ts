import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { aiAllowed, deptFor, isDept } from '@/lib/assistant/questions';
import { capState, monthKey, settingProblem } from '@/lib/assistant/settings';
import { tokenize } from '@/lib/assistant/search';
import { editLog, getAssistantSettings, notify } from './common';
import { monthSpendUsd } from './ai';

/** Admin side of Ask Ceebuild: Ask-admin queue, FAQ, AI access per user, settings, usage report. */

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

// ---- Ask-admin queue

export async function listQueue(status: string) {
  const rows = await prisma.assistantAdminQueue.findMany({
    where: { deletedAt: null, ...(status === 'ALL' ? {} : { status }) },
    orderBy: { id: 'desc' },
    take: 300,
  });
  return rows.map((r) => ({ id: r.id, userName: r.userName, role: r.role, dept: r.dept, question: r.question, page: r.page, status: r.status, answer: r.answer, answeredByName: r.answeredByName, answeredAt: iso(r.answeredAt), faqId: r.faqId, createdAt: r.createdAt.toISOString() }));
}

/** Answer a queued question (the asker is notified in-app); `faq` also adds it to the FAQ for the dept. */
export async function answerQueue(user: AuthUser, id: number, input: Record<string, unknown>) {
  const r = await prisma.assistantAdminQueue.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Question not found.');
  const answer = str(input.answer, 4000);
  const close = input.close === true;
  if (!close && answer.length < 2) throw new UserError('Write the answer.');
  const asFaq = input.faq === true;
  return prisma.$transaction(async (tx) => {
    let faqId: number | null = null;
    if (asFaq) {
      const dept = isDept(input.faqDept) || input.faqDept === 'ALL' ? String(input.faqDept) : (r.dept ?? 'ALL');
      const faq = await tx.assistantFaq.create({ data: { dept, question: str(input.faqQuestion, 500) || r.question, keywords: str(input.keywords, 500) || null, answer, fromQueueId: r.id, createdByName: user.name } });
      faqId = faq.id;
      await editLog(tx, user, 'assistant_faq', faq.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ dept, question: faq.question }));
    }
    const status = close ? 'CLOSED' : asFaq ? 'FAQ' : 'ANSWERED';
    await tx.assistantAdminQueue.update({ where: { id }, data: { status, answer: answer || r.answer, answeredByName: user.name, answeredAt: new Date(), faqId: faqId ?? r.faqId } });
    await editLog(tx, user, 'assistant_admin_queue', id, 'status', r.status, status);
    if (answer) await notify(tx, [r.userId], { kind: 'ASK_ADMIN', title: `Admin answered: ${r.question.slice(0, 120)}`, body: answer, link: null });
    return { id, status, faqId };
  });
}

/** Questions asked to Admin at least FAQ_SUGGEST_MIN times (same words) and not yet in the FAQ. */
export async function faqSuggestions() {
  const s = await getAssistantSettings();
  const rows = await prisma.assistantAdminQueue.findMany({ where: { deletedAt: null, faqId: null }, select: { id: true, question: true, dept: true }, orderBy: { id: 'desc' }, take: 1000 });
  const groups = new Map<string, { key: string; question: string; count: number; ids: number[]; depts: Set<string> }>();
  for (const r of rows) {
    const key = [...new Set(tokenize(r.question).filter((w) => w.length >= 3))].sort().join(' ');
    if (!key) continue;
    const g = groups.get(key) ?? { key, question: r.question, count: 0, ids: [], depts: new Set<string>() };
    g.count++;
    g.ids.push(r.id);
    if (r.dept) g.depts.add(r.dept);
    groups.set(key, g);
  }
  return [...groups.values()].filter((g) => g.count >= s.faqSuggestMin).sort((a, b) => b.count - a.count).map((g) => ({ question: g.question, count: g.count, ids: g.ids, depts: [...g.depts] }));
}

// ---- FAQ

export async function listFaq() {
  return (await prisma.assistantFaq.findMany({ orderBy: [{ active: 'desc' }, { id: 'desc' }] })).map((f) => ({ id: f.id, dept: f.dept, question: f.question, keywords: f.keywords, answer: f.answer, active: f.active, createdByName: f.createdByName, updatedAt: f.updatedAt.toISOString() }));
}

export async function saveFaq(user: AuthUser, input: Record<string, unknown>) {
  const dept = isDept(input.dept) || input.dept === 'ALL' ? String(input.dept) : 'ALL';
  const question = str(input.question, 500);
  const answer = str(input.answer, 4000);
  if (question.length < 3 || answer.length < 2) throw new UserError('Question and answer are required.');
  const data = { dept, question, answer, keywords: str(input.keywords, 500) || null, active: input.active !== false };
  const id = Number(input.id);
  if (Number.isInteger(id) && id > 0) {
    const old = await prisma.assistantFaq.findUnique({ where: { id } });
    if (!old) throw new UserError('FAQ not found.');
    await prisma.assistantFaq.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
    await editLog(prisma, user, 'assistant_faq', id, 'ALL_FIELDS', JSON.stringify({ dept: old.dept, question: old.question, answer: old.answer, active: old.active }), JSON.stringify(data));
    return { id };
  }
  const f = await prisma.assistantFaq.create({ data: { ...data, createdByName: user.name } });
  await editLog(prisma, user, 'assistant_faq', f.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify(data));
  return { id: f.id };
}

// ---- Users: department + AI access (switch AI on for a named user without a rebuild)

export async function listUserProfiles() {
  const [users, profiles] = await Promise.all([
    prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true, username: true, role: true }, orderBy: { name: 'asc' } }),
    prisma.assistantUserProfile.findMany(),
  ]);
  const by = new Map(profiles.map((p) => [p.userId, p]));
  return users.map((u) => {
    const p = by.get(u.id);
    return { userId: u.id, name: u.name, username: u.username, role: u.role, dept: p?.dept ?? null, effectiveDept: deptFor(u.role, p?.dept), aiEnabled: p?.aiEnabled ?? false, ai: aiAllowed(u.role, p?.aiEnabled), updatedByName: p?.updatedByName ?? null };
  });
}

export async function setUserProfile(user: AuthUser, userId: number, input: Record<string, unknown>) {
  const target = await prisma.user.findUnique({ where: { id: userId } });
  if (!target) throw new UserError('User not found.');
  const old = await prisma.assistantUserProfile.findUnique({ where: { userId } });
  const dept = input.dept === null || input.dept === '' ? null : isDept(input.dept) ? input.dept : undefined;
  if (input.dept !== undefined && dept === undefined) throw new UserError('Unknown department.');
  const aiEnabled = input.aiEnabled === undefined ? (old?.aiEnabled ?? false) : input.aiEnabled === true;
  const next = { dept: dept === undefined ? (old?.dept ?? null) : dept, aiEnabled };
  await prisma.assistantUserProfile.upsert({ where: { userId }, create: { userId, ...next, updatedByName: user.name }, update: { ...next, updatedByName: user.name, updatedAt: new Date() } });
  await editLog(prisma, user, 'assistant_user_profiles', userId, 'ALL_FIELDS', old ? JSON.stringify({ dept: old.dept, aiEnabled: old.aiEnabled }) : 'NONE (New Record)', JSON.stringify(next));
  return { userId, ...next };
}

// ---- Settings

export async function listSettings() {
  return (await prisma.assistantSetting.findMany({ orderBy: { key: 'asc' } })).map((s) => ({ key: s.key, value: s.value, note: s.note, updatedByName: s.updatedByName, updatedAt: s.updatedAt.toISOString() }));
}
export async function updateSetting(user: AuthUser, key: unknown, value: unknown) {
  const k = str(key, 60);
  const v = str(value, 100);
  const problem = settingProblem(k, v);
  if (problem) throw new UserError(problem);
  const old = await prisma.assistantSetting.findUnique({ where: { key: k } });
  await prisma.assistantSetting.upsert({ where: { key: k }, create: { key: k, value: v, updatedByName: user.name }, update: { value: v, updatedByName: user.name, updatedAt: new Date() } });
  await editLog(prisma, user, 'assistant_settings', 0, k, old?.value ?? null, v);
  return { key: k, value: v };
}

// ---- Usage report

export async function usageReport(days: number) {
  const since = new Date(Date.now() - Math.max(1, Math.min(days, 366)) * 86_400_000);
  const month = monthKey();
  const s = await getAssistantSettings();
  const [byDept, byQuestion, spendRows, fbByModule, fbByUser, unanswered] = await Promise.all([
    prisma.$queryRaw<{ dept: string | null; mode: string; asked: number; unanswered: number }[]>(Prisma.sql`
      SELECT dept, mode, count(*)::int AS asked, count(*) FILTER (WHERE NOT answered)::int AS unanswered
      FROM assistant_messages WHERE sender = 'ASSISTANT' AND created_at >= ${since} GROUP BY 1, 2 ORDER BY 1, 2`),
    prisma.$queryRaw<{ question_key: string; asked: number }[]>(Prisma.sql`
      SELECT question_key, count(*)::int AS asked FROM assistant_messages
      WHERE sender = 'ASSISTANT' AND question_key IS NOT NULL AND created_at >= ${since} GROUP BY 1 ORDER BY 2 DESC`),
    prisma.$queryRaw<{ month: string; user_name: string | null; calls: number; input_tokens: number; output_tokens: number; cost: number }[]>(Prisma.sql`
      SELECT month, user_name, count(*)::int AS calls, sum(input_tokens)::int AS input_tokens, sum(output_tokens)::int AS output_tokens, sum(cost_usd)::float AS cost
      FROM ai_spend_ledger WHERE created_at >= ${since} GROUP BY 1, 2 ORDER BY 1 DESC, 6 DESC`),
    prisma.$queryRaw<{ month: string; module: string | null; type: string; n: number }[]>(Prisma.sql`
      SELECT to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month, module, type, count(*)::int AS n
      FROM feedback_items WHERE deleted_at IS NULL AND created_at >= ${since} GROUP BY 1, 2, 3 ORDER BY 1 DESC, 4 DESC`),
    prisma.$queryRaw<{ month: string; user_name: string | null; n: number }[]>(Prisma.sql`
      SELECT to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month, user_name, count(*)::int AS n
      FROM feedback_items WHERE deleted_at IS NULL AND created_at >= ${since} GROUP BY 1, 2 ORDER BY 1 DESC, 3 DESC`),
    weeklyUnanswered(),
  ]);
  return {
    since: since.toISOString(),
    byDept,
    byQuestion,
    spend: { month, ...capState(await monthSpendUsd(month), s), model: s.aiModel, rows: spendRows },
    feedbackByModule: fbByModule,
    feedbackByUser: fbByUser,
    unanswered,
  };
}

/** Weekly unanswered list: questions of the last 7 days the assistant could not answer. */
export async function weeklyUnanswered() {
  const since = new Date(Date.now() - 7 * 86_400_000);
  const answers = await prisma.assistantMessage.findMany({ where: { sender: 'ASSISTANT', answered: false, createdAt: { gte: since } }, orderBy: { id: 'desc' }, take: 300 });
  if (!answers.length) return [];
  // The user's question is the USER message just before each unanswered answer.
  const qs = await prisma.assistantMessage.findMany({ where: { sender: 'USER', conversationId: { in: [...new Set(answers.map((a) => a.conversationId))] }, createdAt: { gte: since } }, orderBy: { id: 'asc' } });
  const convUsers = await prisma.assistantConversation.findMany({ where: { id: { in: [...new Set(answers.map((a) => a.conversationId))] } }, select: { id: true, userName: true } });
  const nameOf = new Map(convUsers.map((c) => [c.id, c.userName]));
  return answers.map((a) => {
    const q = qs.filter((m) => m.conversationId === a.conversationId && m.id < a.id).pop();
    return { id: a.id, at: a.createdAt.toISOString(), userName: nameOf.get(a.conversationId) ?? null, dept: a.dept, mode: a.mode, question: q?.text ?? '–', answer: a.text, page: a.page };
  });
}
