import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { moveStage, type StageRow } from '@/lib/factory/machineStages';

// Machine stages master (Puja 05-12-2026; migration 20261207160000_machine_stages). Read with guarded raw SQL so the
// app works before the migration: stages = null then (the tiles group by machine operation).

/** Admin, or Satya (Production with the drawing-editor tick) – the same people who keep the floor masters. */
async function canManage(user: AuthUser): Promise<boolean> {
  if (isAdminRole(user.role)) return true;
  if (String(user.role).split('+').includes('Production')) {
    const u = await prisma.user.findUnique({ where: { id: user.id }, select: { drawingEditor: true } });
    return !!u?.drawingEditor;
  }
  return false;
}

/** Active stages in order + machine -> stage; null when the master is not on the server yet. */
export async function machineStages(): Promise<{ stages: StageRow[]; stageOf: Map<number, number | null> } | null> {
  try {
    const [stages, ms] = await Promise.all([
      prisma.$queryRaw<StageRow[]>(Prisma.sql`SELECT id, name, hi_name AS "hiName", sort_order AS "sortOrder" FROM machine_stages WHERE active ORDER BY sort_order, name`),
      prisma.$queryRaw<{ id: number; stageId: number | null }[]>(Prisma.sql`SELECT id, stage_id AS "stageId" FROM machines`),
    ]);
    return { stages, stageOf: new Map(ms.map((m) => [m.id, m.stageId])) };
  } catch {
    return null;
  }
}

/** Page data: stages, machines with their stage, and whether this user may change them. */
export async function machineStagesPage(user: AuthUser) {
  const [st, machines, manage] = await Promise.all([
    machineStages(),
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, name: true, operation: true } }),
    canManage(user),
  ]);
  return { setUp: !!st, stages: st?.stages ?? [], machines: machines.map((m) => ({ ...m, stageId: st?.stageOf.get(m.id) ?? null })), canManage: manage };
}

async function guard(user: AuthUser) {
  if (!(await canManage(user))) throw new UserError('Only Satya or an Admin can change the machine stages.');
  if (!(await machineStages())) throw new UserError('Machine stages are not set up on the server yet (migration 20261207160000_machine_stages).');
}

/** Move a stage one place up / down in the workflow; the whole order is renumbered 1..n and logged. */
export async function reorderStage(id: number, dir: -1 | 1, user: AuthUser) {
  await guard(user);
  const { stages } = (await machineStages())!;
  const s = stages.find((x) => x.id === id);
  if (!s) throw new UserError('Stage not found.');
  const order = moveStage(stages, id, dir);
  await prisma.$transaction(async (tx) => {
    for (const [sid, n] of order) {
      const before = stages.find((x) => x.id === sid)!.sortOrder;
      if (before === n) continue;
      await tx.$executeRaw(Prisma.sql`UPDATE machine_stages SET sort_order = ${n}, updated_by_name = ${user.name}, updated_at = now() WHERE id = ${sid}`);
      await tx.editLog.create({ data: { tableName: 'machine_stages', recordId: sid, fieldName: 'sort_order', oldValue: String(before), newValue: String(n), ...auditUser(user) } });
    }
  });
  return `${s.name} moved ${dir < 0 ? 'up' : 'down'}.`;
}

/** Rename a stage (English / Hindi). */
export async function renameStage(id: number, nameIn: unknown, hiIn: unknown, user: AuthUser) {
  await guard(user);
  const name = String(nameIn ?? '').trim().slice(0, 60);
  const hi = String(hiIn ?? '').trim().slice(0, 60) || null;
  if (!name) throw new UserError('Stage name is required.');
  const rows = await prisma.$queryRaw<{ name: string; hi: string | null }[]>(Prisma.sql`SELECT name, hi_name AS hi FROM machine_stages WHERE id = ${id}`);
  if (!rows[0]) throw new UserError('Stage not found.');
  try {
    await prisma.$executeRaw(Prisma.sql`UPDATE machine_stages SET name = ${name}, hi_name = ${hi}, updated_by_name = ${user.name}, updated_at = now() WHERE id = ${id}`);
  } catch {
    throw new UserError(`A stage called ${name} already exists.`);
  }
  await prisma.editLog.create({ data: { tableName: 'machine_stages', recordId: id, fieldName: 'name', oldValue: `${rows[0].name} / ${rows[0].hi ?? ''}`, newValue: `${name} / ${hi ?? ''}`, ...auditUser(user) } });
  return `Stage renamed to ${name}.`;
}

/** Add a stage at the end of the workflow. */
export async function addStage(nameIn: unknown, hiIn: unknown, user: AuthUser) {
  await guard(user);
  const name = String(nameIn ?? '').trim().slice(0, 60);
  if (!name) throw new UserError('Stage name is required.');
  const rows = await prisma.$queryRaw<{ id: number }[]>(Prisma.sql`
    INSERT INTO machine_stages (name, hi_name, sort_order, updated_by_name)
    SELECT ${name}, ${String(hiIn ?? '').trim().slice(0, 60) || null}, coalesce(max(sort_order), 0) + 1, ${user.name} FROM machine_stages
    ON CONFLICT (name) DO UPDATE SET active = TRUE RETURNING id`);
  await prisma.editLog.create({ data: { tableName: 'machine_stages', recordId: rows[0].id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: name, ...auditUser(user) } });
  return `Stage ${name} added at the end.`;
}

/** Put a machine in a stage (null = not assigned). */
export async function setMachineStage(machineId: number, stageId: number | null, user: AuthUser) {
  await guard(user);
  const m = await prisma.machine.findUnique({ where: { id: machineId }, select: { code: true } });
  if (!m) throw new UserError('Machine not found.');
  const before = await prisma.$queryRaw<{ s: string | null }[]>(Prisma.sql`SELECT s.name AS s FROM machines m LEFT JOIN machine_stages s ON s.id = m.stage_id WHERE m.id = ${machineId}`);
  const after = stageId ? await prisma.$queryRaw<{ name: string }[]>(Prisma.sql`SELECT name FROM machine_stages WHERE id = ${stageId}`) : [];
  if (stageId && !after[0]) throw new UserError('Stage not found.');
  await prisma.$executeRaw(Prisma.sql`UPDATE machines SET stage_id = ${stageId} WHERE id = ${machineId}`);
  await prisma.editLog.create({ data: { tableName: 'machines', recordId: machineId, fieldName: 'stage_id', oldValue: before[0]?.s ?? 'not assigned', newValue: after[0]?.name ?? 'not assigned', ...auditUser(user) } });
  return `${m.code} → ${after[0]?.name ?? 'not assigned'}.`;
}
