import 'server-only';
import { cache } from 'react';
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
}

export async function saveFix(f: SaveFix, user: AuthUser) {
  const status: FixStatus = f.noted ? 'NOTED' : f.ruleOk ? 'AUTO' : 'PENDING_ADMIN';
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
  await log(row.id, 'FIX', null, { list: f.listKey, row: f.rowKey, action: f.action, status, target: f.targetLabel, reason: f.reason, ruleNote: f.ruleNote, alsoCloses: f.alsoCloses }, who);
  return { id: row.id, status };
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
