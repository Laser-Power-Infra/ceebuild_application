import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { hasAnyRole, isAdminRole } from '@/lib/auth/session';
import type { AuthUser } from '@/lib/auth/server';
import { audit, type Tx } from '@/modules/rm/server/common';
import { allStagesChanges, JOB_NOT_SET_UP, jobLabel, labourDiffers, parseJobTo, resolveJobAllocation, type JobAllocation, type JobTo, type StageJob } from '@/lib/planning/jobAllocation';
import { OPERATION_LABELS, isOperation } from '@/lib/planning/machines';
import { contractorNames, fabContractors, type ContractorOption } from './labour';

// Job allocation per production card stage (Puja 07-12-2026; rules in src/lib/planning/jobAllocation.ts). Stored on
// card_operation.job_to / job_contractor_party_id / job_set_by / job_set_at (migration
// 20261212090100_card_job_allocation), read / written with guarded raw SQL so the app keeps working before the
// migration is applied (not set up = no allocation shown, "not set up yet" on the card screen). The column check uses
// information_schema, so it never aborts a running transaction.

const sql = Prisma.sql;
type Db = Tx | typeof prisma;
const opLabel = (op: string) => (isOperation(op) ? OPERATION_LABELS[op] : op);

/** The job allocation columns exist (migration applied). */
export async function jobAllocationReady(db: Db = prisma): Promise<boolean> {
  try {
    const r = await db.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'card_operation' AND column_name IN ('job_to', 'job_contractor_party_id', 'job_set_by', 'job_set_at')`);
    return (r[0]?.n ?? 0) === 4;
  } catch {
    return false;
  }
}

/** Allocations of card operations by op id (only the set ones); null = not set up on the server yet. */
export async function jobAllocationsFor(opIds: number[], db: Db = prisma): Promise<Map<number, JobAllocation> | null> {
  if (!(await jobAllocationReady(db))) return null;
  const ids = [...new Set(opIds.filter((x) => Number.isSafeInteger(x) && x > 0))];
  if (!ids.length) return new Map();
  const rows = await db.$queryRaw<{ id: number; to: string; cid: number | null; by: string | null; at: Date | null }[]>(sql`
    SELECT id, job_to AS "to", job_contractor_party_id AS cid, job_set_by AS by, job_set_at AS at
    FROM card_operation WHERE id IN (${Prisma.join(ids)}) AND job_to IS NOT NULL`);
  const names = await contractorNames(rows.map((r) => r.cid));
  return new Map(
    rows
      .filter((r) => r.to === 'INHOUSE' || r.to === 'CONTRACTOR')
      .map((r) => [r.id, { to: r.to as JobTo, contractorPartyId: r.cid, contractorName: r.cid ? (names.get(r.cid) ?? null) : null, setBy: r.by, setAt: r.at?.toISOString() ?? null }]),
  );
}

/** Who may allocate: Admin, or Production (among combined roles) with the Drawing editor tick (Satya). */
export async function canAllocateJobs(user: { id: number; role: string }): Promise<boolean> {
  if (isAdminRole(user.role)) return true;
  if (!hasAnyRole(user.role, ['Production'])) return false;
  const u = await prisma.user.findUnique({ where: { id: user.id }, select: { drawingEditor: true } });
  return !!u?.drawingEditor;
}

/** Card screen context: may this user allocate, the contractor list, migration applied. */
export async function jobAllocationContext(user: AuthUser): Promise<{ canEdit: boolean; setUp: boolean; contractors: ContractorOption[] }> {
  const [canEdit, setUp, contractors] = await Promise.all([canAllocateJobs(user), jobAllocationReady(), fabContractors()]);
  return { canEdit, setUp, contractors };
}

/**
 * Set / clear the job allocation of one stage (opId) or of every stage of the card (opId null = "All stages").
 * Not after the card (or its plan) is closed. Only the stages that change are written; each change in edit_logs.
 */
export async function setCardJob(i: { cardId: number; opId: number | null; to: unknown; contractorPartyId: unknown }, user: AuthUser) {
  if (!(await canAllocateJobs(user))) throw new UserError('Only Puja (Admin) and Tanmay (Production, drawing editor) can allocate the job of a card.');
  let to: JobTo | null;
  try {
    to = parseJobTo(i.to);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  const chosen = Number(i.contractorPartyId);
  let next: { to: JobTo; contractorPartyId: number | null } | null;
  const contractors = await fabContractors();
  try {
    next = resolveJobAllocation(to, Number.isSafeInteger(chosen) && chosen > 0 ? chosen : null, contractors);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  if (!(await jobAllocationReady())) throw new UserError(JOB_NOT_SET_UP);
  const names = new Map(contractors.map((c) => [c.id, c.name]));
  return prisma.$transaction(async (tx) => {
    const card = await tx.planCard.findUnique({ where: { id: i.cardId }, include: { ops: { orderBy: { sequence: 'asc' } }, plan: { select: { status: true, planNo: true } } } });
    if (!card) throw new UserError('Card not found.');
    if (card.status === 'CLOSED') throw new UserError(`${card.cardNo} is closed: the job allocation cannot be changed.`);
    if (card.plan.status === 'CLOSED') throw new UserError(`Plan ${card.plan.planNo} is closed: the job allocation cannot be changed.`);
    const ops = i.opId ? card.ops.filter((o) => o.id === i.opId) : card.ops;
    if (!ops.length) throw new UserError(i.opId ? `Stage not found on ${card.cardNo}.` : `${card.cardNo} has no stages.`);
    const cur = await jobAllocationsFor(ops.map((o) => o.id), tx);
    const stages: StageJob[] = ops.map((o) => ({ opId: o.id, operation: o.operation, job: cur?.get(o.id) ?? null }));
    const changes = allStagesChanges(stages, next);
    const newText = next ? jobLabel({ to: next.to, contractorName: next.contractorPartyId ? (names.get(next.contractorPartyId) ?? `#${next.contractorPartyId}`) : null }) : 'not set';
    for (const s of changes) {
      await tx.$executeRaw(sql`UPDATE card_operation SET job_to = ${next?.to ?? null}, job_contractor_party_id = ${next?.contractorPartyId ?? null},
        job_set_by = ${next ? user.name : null}, job_set_at = ${next ? new Date() : null} WHERE id = ${s.opId}`);
      await audit(tx, user, 'card_operation', s.opId, 'job_to', `${card.cardNo} ${opLabel(s.operation)}: ${jobLabel(s.job)}`, `${card.cardNo} ${opLabel(s.operation)}: ${newText}${i.opId ? '' : ' (all stages)'}`);
    }
    return { cardNo: card.cardNo, changed: changes.length, stages: ops.length, label: newText };
  });
}

/**
 * Production entry against a card stage: when "done by" differs from the stage's allocation, an edit_logs note on
 * the entry ("Done by differs from card allocation (card: X, entry: Y)"). Never blocks the entry.
 */
export async function noteLabourVsAllocation(tx: Tx, user: AuthUser, a: { opId: number; entryId: number; labourBy: string | null; contractorPartyId: number | null }) {
  const m = await jobAllocationsFor([a.opId], tx);
  const alloc = m?.get(a.opId) ?? null;
  if (!alloc) return null;
  const name = a.contractorPartyId ? ((await contractorNames([a.contractorPartyId])).get(a.contractorPartyId) ?? null) : null;
  const note = labourDiffers(alloc, { labourBy: a.labourBy, contractorPartyId: a.contractorPartyId, contractorName: name });
  if (note) await audit(tx, user, 'production_entry', a.entryId, 'labour_vs_card_allocation', jobLabel(alloc), note);
  return note;
}
