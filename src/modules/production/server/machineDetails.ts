import 'server-only';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { breakdownHours, downtimeByMonth, istMonth } from '@/lib/planning/breakdowns';
import { logEdit, numOf, obj, optInt, optNum, str } from '@/modules/registers/server/parse';

// Machine master details (Puja 01-12-2026, checklist item 32): manpower per shift, processes, capacity and
// the breakdown log (from, to, reason, action) with downtime hours per month.

export interface BreakdownView {
  id: number;
  machineId: number;
  fromAt: string;
  toAt: string | null;
  hours: number;
  reason: string;
  actionTaken: string | null;
  createdByName: string | null;
}
export interface MachineDetailView {
  id: number;
  code: string;
  name: string;
  operation: string;
  active: boolean;
  machineStatus: string | null;
  operatorsPerShift: number | null;
  helpersPerShift: number | null;
  processes: string[];
  capacityQty: number | null;
  capacityUnit: string | null;
  /** S3 equipment master capacity text, as loaded. */
  capacityText: string | null;
  shiftsPerDay: number;
  down: boolean;
  downtime: Record<string, number>;
  breakdowns: BreakdownView[];
}

/** "yyyy-mm-ddThh:mm" typed in IST -> Date. */
function istDateTime(v: unknown, label: string, required: boolean): Date | null {
  const s = String(v ?? '').trim();
  if (!s) {
    if (required) throw new UserError(`${label} is required.`);
    return null;
  }
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})$/);
  const d = m ? new Date(`${m[1]}T${m[2]}:00+05:30`) : new Date(s);
  if (Number.isNaN(d.getTime())) throw new UserError(`${label} must be a date and time.`);
  return d;
}

export async function machineDetails(months = 6): Promise<{ months: string[]; machines: MachineDetailView[] }> {
  const now = new Date();
  const monthList: string[] = [];
  for (let i = months - 1; i >= 0; i--) monthList.push(istMonth(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 15)));
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  const [ms, bds] = await Promise.all([
    prisma.machine.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] }),
    prisma.machineBreakdown.findMany({ where: { OR: [{ toAt: null }, { toAt: { gte: since } }] }, orderBy: { fromAt: 'desc' } }),
  ]);
  const nowIso = now.toISOString();
  return {
    months: monthList,
    machines: ms.map((m) => {
      const mine = bds.filter((b) => b.machineId === m.id);
      const spans = mine.map((b) => ({ fromAt: b.fromAt.toISOString(), toAt: b.toAt?.toISOString() ?? null }));
      const dt = downtimeByMonth(spans, nowIso);
      return {
        id: m.id,
        code: m.code,
        name: m.name,
        operation: m.operation,
        active: m.active,
        machineStatus: m.machineStatus,
        operatorsPerShift: m.operatorsPerShift,
        helpersPerShift: m.helpersPerShift,
        processes: m.processes,
        capacityQty: numOf(m.capacityQty),
        capacityUnit: m.capacityUnit,
        capacityText: m.capacity,
        shiftsPerDay: m.shiftsPerDay,
        down: mine.some((b) => b.toAt === null),
        downtime: Object.fromEntries(monthList.map((k) => [k, dt.get(k) ?? 0])),
        breakdowns: mine.slice(0, 20).map((b, idx) => ({
          id: b.id,
          machineId: b.machineId,
          fromAt: b.fromAt.toISOString(),
          toAt: b.toAt?.toISOString() ?? null,
          hours: breakdownHours(spans[idx], nowIso),
          reason: b.reason,
          actionTaken: b.actionTaken,
          createdByName: b.createdByName,
        })),
      };
    }),
  };
}

/** Manpower, processes, capacity (Admin – machine master). */
export async function updateMachineDetails(id: number, raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const data: { operatorsPerShift?: number | null; helpersPerShift?: number | null; processes?: string[]; capacityQty?: number | null; capacityUnit?: string | null } = {};
  if ('operatorsPerShift' in i) data.operatorsPerShift = optInt(i.operatorsPerShift, 'Operators per shift', 50);
  if ('helpersPerShift' in i) data.helpersPerShift = optInt(i.helpersPerShift, 'Helpers per shift', 50);
  if ('processes' in i) {
    const list = (Array.isArray(i.processes) ? i.processes : String(i.processes ?? '').split(','))
      .map((x) => String(x).replace(/\s+/g, ' ').trim().toUpperCase())
      .filter(Boolean);
    data.processes = [...new Set(list)].slice(0, 20);
  }
  if ('capacityQty' in i) data.capacityQty = optNum(i.capacityQty, 'Capacity', { max: 1e9 });
  if ('capacityUnit' in i) data.capacityUnit = str(i.capacityUnit, 40);
  if ('capacityUnit' in i && data.capacityQty !== undefined && data.capacityQty !== null && !data.capacityUnit) throw new UserError('Give the capacity unit (e.g. kg/shift, holes/hour, max size mm).');
  return prisma.$transaction(async (tx) => {
    const before = await tx.machine.findUnique({ where: { id } });
    if (!before) throw new UserError('Machine not found.');
    await tx.machine.update({ where: { id }, data });
    const b = before as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(data)) {
      const old = k === 'capacityQty' ? numOf(before.capacityQty) : b[k];
      if (JSON.stringify(old ?? null) !== JSON.stringify(v ?? null)) await logEdit(tx, user, 'machines', id, k, old ?? null, v ?? null);
    }
    return { id };
  });
}

/** Log a breakdown (shop floor). "To" blank = still down. */
export async function addBreakdown(machineId: number, raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const fromAt = istDateTime(i.fromAt, 'Breakdown from', true)!;
  const toAt = istDateTime(i.toAt, 'Breakdown to', false);
  if (toAt && toAt < fromAt) throw new UserError('"To" is before "From".');
  if (fromAt.getTime() > Date.now() + 3_600_000) throw new UserError('"From" is in the future.');
  const reason = str(i.reason, 300);
  if (!reason) throw new UserError('Reason is required.');
  return prisma.$transaction(async (tx) => {
    const m = await tx.machine.findUnique({ where: { id: machineId }, select: { code: true } });
    if (!m) throw new UserError('Machine not found.');
    if (!toAt && (await tx.machineBreakdown.findFirst({ where: { machineId, toAt: null }, select: { id: true } }))) throw new UserError(`${m.code} already has an open breakdown – close it first.`);
    const b = await tx.machineBreakdown.create({ data: { machineId, fromAt, toAt, reason, actionTaken: str(i.actionTaken, 300), remarks: str(i.remarks, 300), createdByName: user.name } });
    await logEdit(tx, user, 'machine_breakdowns', b.id, 'CREATED', null, { machine: m.code, fromAt, toAt, reason });
    return { id: b.id };
  });
}

/** Close an open breakdown: back in service at `toAt`, with the action taken. */
export async function closeBreakdown(id: number, raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const toAt = istDateTime(i.toAt, 'Back in service at', true)!;
  return prisma.$transaction(async (tx) => {
    const b = await tx.machineBreakdown.findUnique({ where: { id } });
    if (!b) throw new UserError('Breakdown not found.');
    if (toAt < b.fromAt) throw new UserError('"To" is before the breakdown start.');
    const action = str(i.actionTaken, 300) ?? b.actionTaken;
    await tx.machineBreakdown.update({ where: { id }, data: { toAt, actionTaken: action } });
    await logEdit(tx, user, 'machine_breakdowns', id, 'to_at', b.toAt?.toISOString() ?? null, `${toAt.toISOString()}${action ? ` · ${action}` : ''}`);
    return { id };
  });
}

export async function deleteBreakdown(id: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const b = await tx.machineBreakdown.findUnique({ where: { id } });
    if (!b) throw new UserError('Breakdown not found.');
    await tx.machineBreakdown.delete({ where: { id } });
    await logEdit(tx, user, 'machine_breakdowns', id, 'DELETED', { machineId: b.machineId, fromAt: b.fromAt, toAt: b.toAt, reason: b.reason }, null);
    return { id };
  });
}
