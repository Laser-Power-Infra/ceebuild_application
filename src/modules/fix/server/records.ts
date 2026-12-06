import 'server-only';
import { cache } from 'react';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { rowStates, type FixAction, type FixRecordLite, type FixStatus, type RowFixState } from '@/lib/fix/core';

// Fix records (Puja 06-12-2026, shared by every flag / gap / pending list). Every save / decision is in edit_logs.

const MIGRATION = 'Fix table missing – apply migration 20261208090000_fix_framework on the server (after a DB backup).';
const missing = (e: unknown) => /fix_records|tally_item_map/.test((e as Error)?.message ?? '') && /does not exist|relation/i.test((e as Error)?.message ?? '');
export const fixTableMissing = missing;
export const FIX_MIGRATION_TEXT = MIGRATION;

/** Row states of one list (per request). Empty when the table is not there yet. */
export const fixStates = cache(async (listKey: string): Promise<Map<string, RowFixState>> => {
  const rows = await prisma.fixRecord.findMany({ where: { listKey }, orderBy: [{ fixedAt: 'asc' }, { id: 'asc' }] }).catch(() => [] as FixRecordLite[]);
  return rowStates(rows as FixRecordLite[]);
});

/** Fixes waiting for Admin (all lists, or one). */
export async function pendingFixes(listKey?: string) {
  const rows = await prisma.fixRecord.findMany({ where: { ...(listKey ? { listKey } : {}) }, orderBy: [{ fixedAt: 'asc' }, { id: 'asc' }] }).catch(() => []);
  // latest record per row decides; only the ones still waiting
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) latest.set(`${r.listKey}|${r.rowKey}`, r);
  return [...latest.values()].filter((r) => r.status === 'PENDING_ADMIN');
}

const log = (id: number, field: string, oldV: unknown, newV: unknown, who: { userId?: number | null; userName: string }) =>
  prisma.editLog.create({ data: { tableName: 'fix_records', recordId: id, fieldName: field, oldValue: oldV == null ? null : JSON.stringify(oldV), newValue: JSON.stringify(newV), userId: who.userId ?? null, userName: who.userName } });

export interface SaveFix {
  listKey: string;
  rowKey: string;
  alsoCloses?: string[];
  action: FixAction;
  /** true = within the rules (applies at once); false = waits for Admin. NOTED for "to be booked" notes. */
  ruleOk: boolean;
  noted?: boolean;
  ruleNote?: string | null;
  targetRef?: string | null;
  targetLabel?: string | null;
  reason?: string | null;
  owner?: string | null;
  /** The fix used the AI's suggestion: kept for Puja's review with a remark (Puja 06-12-2026). */
  ai?: boolean;
}

export const AI_REVIEW_NOTE = "AI applied – for Puja's review";

export async function saveFix(f: SaveFix, user: AuthUser) {
  const status: FixStatus = f.noted ? 'NOTED' : f.ruleOk ? 'AUTO' : 'PENDING_ADMIN';
  if (f.ai) f = { ...f, ruleNote: f.ruleNote ? `${AI_REVIEW_NOTE}; ${f.ruleNote}` : AI_REVIEW_NOTE };
  const who = auditUser(user);
  const row = await prisma.fixRecord
    .create({
      data: {
        listKey: f.listKey,
        rowKey: f.rowKey.slice(0, 300),
        alsoCloses: (f.alsoCloses ?? []).map((k) => k.slice(0, 300)),
        action: f.action,
        status,
        targetRef: f.targetRef ?? null,
        targetLabel: f.targetLabel ?? null,
        reason: f.reason ?? null,
        ruleNote: f.ruleNote ?? null,
        owner: f.owner ?? null,
        fixedById: who.userId ?? null,
        fixedByName: who.userName,
      },
    })
    .catch((e) => {
      if (missing(e)) throw new UserError(MIGRATION);
      throw e;
    });
  if (f.ai) await prisma.$executeRaw`UPDATE fix_records SET ai_applied = true WHERE id = ${row.id}`.catch(() => null);
  await log(row.id, 'FIX', null, { list: f.listKey, row: f.rowKey, action: f.action, status, target: f.targetLabel, reason: f.reason, ruleNote: f.ruleNote, alsoCloses: f.alsoCloses, ai: !!f.ai }, who);
  return { id: row.id, status };
}

// ------------------------------------------------------------------ AI-applied fixes: Puja's review with a remark

export interface AiReview {
  id: number;
  listKey: string;
  rowKey: string;
  targetLabel: string | null;
  ruleNote: string | null;
  status: string;
  fixedByName: string;
  fixedAt: Date;
  reviewRemark: string | null;
  reviewedByName: string | null;
  reviewedAt: Date | null;
}
const AI_SELECT = Prisma.sql`SELECT id, list_key AS "listKey", row_key AS "rowKey", target_label AS "targetLabel", rule_note AS "ruleNote", status, fixed_by_name AS "fixedByName", fixed_at AS "fixedAt", review_remark AS "reviewRemark", reviewed_by_name AS "reviewedByName", reviewed_at AS "reviewedAt" FROM fix_records`;

/** AI-applied fixes not reviewed yet (null = migration 20261208130000_fix_ai_review not applied). */
export async function aiReviewList(all = false): Promise<AiReview[] | null> {
  return prisma.$queryRaw<AiReview[]>`${AI_SELECT} WHERE ai_applied AND status <> 'UNDONE' ${all ? Prisma.empty : Prisma.sql`AND reviewed_at IS NULL`} ORDER BY fixed_at DESC LIMIT 500`.catch(() => null);
}

export async function aiReviewOf(id: number): Promise<AiReview | null> {
  const r = await prisma.$queryRaw<AiReview[]>`${AI_SELECT} WHERE id = ${id} AND ai_applied`.catch(() => []);
  return r[0] ?? null;
}

/** Puja reviews an AI-applied fix: OK (remark optional) or not OK (remark needed – the fix is undone, the row opens). */
export async function reviewAiFix(id: number, ok: boolean, remark: string | null, user: AuthUser) {
  const r = await aiReviewOf(id);
  if (!r) throw new UserError('This fix was not applied by AI (or the review columns are not on the server yet – migration 20261208130000_fix_ai_review).');
  if (!ok && !remark) throw new UserError('Give a remark when the AI fix is not right.');
  const text = `${ok ? 'OK' : 'Not OK'}${remark ? ` – ${remark}` : ''}`.slice(0, 1000);
  await prisma.$executeRaw`UPDATE fix_records SET review_remark = ${text}, reviewed_by_name = ${user.name}, reviewed_at = now() WHERE id = ${id}`;
  await log(id, 'AI_REVIEW', { reviewRemark: r.reviewRemark }, { reviewRemark: text }, auditUser(user));
  if (!ok && r.status !== 'REJECTED') await undoFix(id, user, true);
  return { listKey: r.listKey, rowKey: r.rowKey };
}

/** Admin approves / rejects a fix that broke a rule (reject needs a remark). */
export async function decideFix(id: number, approve: boolean, remark: string | null, user: AuthUser) {
  const r = await prisma.fixRecord.findUnique({ where: { id } }).catch(() => null);
  if (!r) throw new UserError('Fix not found.');
  if (r.status !== 'PENDING_ADMIN') throw new UserError('This fix is not waiting for Admin.');
  if (!approve && !remark) throw new UserError('Give a remark to reject.');
  const status: FixStatus = approve ? 'APPROVED' : 'REJECTED';
  await prisma.fixRecord.update({ where: { id }, data: { status, decidedByName: user.name, decidedAt: new Date(), decisionRemark: remark } });
  await log(id, 'DECISION', { status: r.status }, { status, remark }, auditUser(user));
  return { listKey: r.listKey, rowKey: r.rowKey, targetRef: r.targetRef, action: r.action, status };
}

/** Undo a fix (Admin, or the person who made it while it waits): the row opens again. */
export async function undoFix(id: number, user: AuthUser, admin: boolean) {
  const r = await prisma.fixRecord.findUnique({ where: { id } }).catch(() => null);
  if (!r) throw new UserError('Fix not found.');
  if (!admin && !(r.fixedByName === user.name && (r.status === 'PENDING_ADMIN' || r.status === 'NOTED'))) throw new UserError('Only Admin can undo an applied fix.');
  await prisma.fixRecord.create({ data: { listKey: r.listKey, rowKey: r.rowKey, alsoCloses: r.alsoCloses, action: r.action, status: 'UNDONE', targetRef: r.targetRef, targetLabel: r.targetLabel, reason: `Undo of fix #${r.id}`, fixedById: auditUser(user).userId ?? null, fixedByName: user.name } });
  await log(id, 'UNDO', { status: r.status }, { status: 'UNDONE' }, auditUser(user));
  return { listKey: r.listKey, rowKey: r.rowKey, targetRef: r.targetRef, action: r.action };
}
