import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { can } from '@/lib/auth/permissions';
import { aiAllowed, deptFor, type Dept } from '@/lib/assistant/questions';
import { parseSettings, type AssistantSettings } from '@/lib/assistant/settings';
import type { AnswerSource } from '@/lib/assistant/types';

export async function getAssistantSettings(): Promise<AssistantSettings> {
  return parseSettings(await prisma.assistantSetting.findMany({ select: { key: true, value: true } }));
}

export interface AssistantContext {
  user: AuthUser;
  dept: Dept;
  money: boolean;
  /** May use AI mode (Admin, or named user switched on). */
  ai: boolean;
}

export async function contextFor(user: AuthUser): Promise<AssistantContext> {
  const profile = await prisma.assistantUserProfile.findUnique({ where: { userId: user.id } });
  return { user, dept: deptFor(user.role, profile?.dept), money: can(user.role, 'money.view'), ai: aiAllowed(user.role, profile?.aiEnabled) };
}

type Db = Prisma.TransactionClient | typeof prisma;

export function editLog(db: Db, user: AuthUser, table: string, id: number, field: string, oldValue: string | null, newValue: string | null) {
  return db.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue, newValue, ...auditUser(user) } });
}

/** In-app notification(s). Nothing is mailed / sent outside the app. */
export async function notify(db: Db, userIds: (number | null | undefined)[], n: { kind: string; title: string; body?: string | null; link?: string | null }) {
  const ids = [...new Set(userIds.filter((x): x is number => typeof x === 'number' && x > 0))];
  if (!ids.length) return;
  await db.appNotification.createMany({ data: ids.map((userId) => ({ userId, kind: n.kind, title: n.title.slice(0, 300), body: n.body?.slice(0, 2000) ?? null, link: n.link ?? null })) });
}

export async function adminUserIds(): Promise<number[]> {
  return (await prisma.user.findMany({ where: { isActive: true, OR: [{ role: 'Admin' }, { role: { contains: 'Management' } }] }, select: { id: true } })).map((u) => u.id);
}

/** Full-text search over indexed documents (doc_chunks), limited to the department and money rule. */
export async function searchDocs(query: string, dept: Dept, money: boolean, limit: number): Promise<{ title: string; body: string; source: AnswerSource }[]> {
  const rows = await prisma.$queryRaw<{ title: string | null; body: string; link: string | null; source_type: string; source_ref: string; doc_date: Date | null; indexed_at: Date }[]>(Prisma.sql`
    SELECT title, body, link, source_type, source_ref, doc_date, indexed_at
    FROM doc_chunks
    WHERE tsv @@ websearch_to_tsquery('simple', ${query})
      AND (${dept}::text = 'ADMIN' OR dept_scope && ARRAY['ALL', ${dept}::text])
      AND (${money}::boolean OR NOT has_money)
    ORDER BY ts_rank(tsv, websearch_to_tsquery('simple', ${query})) DESC
    LIMIT ${limit}`);
  return rows.map((r) => ({
    title: r.title ?? r.source_ref,
    body: r.body.length > 1200 ? `${r.body.slice(0, 1200)} …` : r.body,
    source: { label: `${r.source_type}: ${r.title ?? r.source_ref}`, link: r.link, dataTime: (r.doc_date ?? r.indexed_at).toISOString() },
  }));
}

export async function guideDocs() {
  const [guides, faq] = await Promise.all([
    prisma.assistantGuide.findMany({ where: { active: true }, orderBy: { id: 'asc' } }),
    prisma.assistantFaq.findMany({ where: { active: true }, orderBy: { id: 'asc' } }),
  ]);
  return { guides, faq };
}
