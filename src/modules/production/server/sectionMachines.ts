import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isOperation } from '@/lib/planning/machines';
import { mapKey, typeLabel } from '@/lib/factory/machineTypeBoard';
import { audit, type Tx } from '@/modules/rm/server/common';

// Section -> machine per machine type (backlog 3.3, Production plan & machines › Orders on machines). Table
// section_machine_map (migration 20261214120000_section_machine_map), read / written with raw SQL: before the
// migration the page shows no mapping and card generation keeps its own machine choice.

const sql = Prisma.sql;
type Db = Tx | typeof prisma;

export async function sectionMapReady(db: Db = prisma): Promise<boolean> {
  // to_regclass never raises, so this is safe inside a transaction too.
  const r = await db.$queryRaw<{ ok: boolean }[]>(sql`SELECT to_regclass('public.section_machine_map') IS NOT NULL AS ok`);
  return r[0]?.ok === true;
}

/** mapKey(section, type) -> machine id; empty before the migration. */
export async function sectionMachineMap(db: Db = prisma): Promise<Map<string, number>> {
  if (!(await sectionMapReady(db))) return new Map();
  const rows = await db.$queryRaw<{ sectionKey: string; type: string; machineId: number }[]>(sql`SELECT section_key AS "sectionKey", machine_type AS type, machine_id AS "machineId" FROM section_machine_map`);
  return new Map(rows.map((r) => [mapKey(r.sectionKey, r.type), r.machineId]));
}

/** Set (or clear with machineId null) the machine of a section for one machine type. Logged in edit_logs. */
export async function setSectionMachine(i: { sectionKey: string; type: string; machineId: number | null }, user: AuthUser) {
  const sectionKey = i.sectionKey.trim().toUpperCase();
  const type = i.type.trim().toUpperCase();
  if (!sectionKey) throw new UserError('Section missing.');
  if (!isOperation(type) || type === 'OTHER') throw new UserError('Choose a machine type.');
  if (!(await sectionMapReady())) throw new UserError('Section → machine mapping is not set up yet (migration 20261214120000_section_machine_map pending – set up by the app on its next start).');
  return prisma.$transaction(async (tx) => {
    const old = await tx.$queryRaw<{ id: number; machineId: number; code: string | null }[]>(sql`SELECT s.id, s.machine_id AS "machineId", m.code FROM section_machine_map s LEFT JOIN machines m ON m.id = s.machine_id
      WHERE s.section_key = ${sectionKey} AND s.machine_type = ${type}`);
    const prev = old[0] ?? null;
    const field = `machine (${sectionKey} · ${typeLabel(type)})`;
    if (i.machineId === null) {
      if (!prev) return { sectionKey, type, machineCode: null, changed: false };
      await tx.$executeRaw(sql`DELETE FROM section_machine_map WHERE id = ${prev.id}`);
      await audit(tx, user, 'section_machine_map', prev.id, field, prev.code, 'NONE (mapping removed)');
      return { sectionKey, type, machineCode: null, changed: true };
    }
    const m = await tx.machine.findUnique({ where: { id: i.machineId }, select: { id: true, code: true, operation: true, active: true } });
    if (!m || !m.active) throw new UserError('Machine not found or not active.');
    if (m.operation.toUpperCase() !== type) throw new UserError(`${m.code} is a ${typeLabel(m.operation)} machine, not ${typeLabel(type)}.`);
    if (prev?.machineId === m.id) return { sectionKey, type, machineCode: m.code, changed: false };
    const row = await tx.$queryRaw<{ id: number }[]>(sql`INSERT INTO section_machine_map (section_key, machine_type, machine_id, updated_by_name, updated_at)
      VALUES (${sectionKey}, ${type}, ${m.id}, ${user.name}, now())
      ON CONFLICT (section_key, machine_type) DO UPDATE SET machine_id = EXCLUDED.machine_id, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()
      RETURNING id`);
    await audit(tx, user, 'section_machine_map', row[0].id, field, prev?.code ?? null, m.code);
    return { sectionKey, type, machineCode: m.code, changed: true };
  });
}
