import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';

// Factory attendance and overtime (user 04-12-2026, main function 6): one row per person per day – status, in / out,
// overtime hours. Table attendance_days (migration 20261204170000_attendance_days), read / written with guarded raw
// SQL so the screen works ("not set up yet") before the migration is applied. Every save is in edit_logs.

export const ATT_STATUS = ['PRESENT', 'ABSENT', 'HALF_DAY', 'LEAVE'] as const;
export interface AttRow { personId: number; name: string; designation: string | null; status: string | null; inTime: string | null; outTime: string | null; otHours: number; remark: string | null; monthOt: number; monthDays: number }

export async function attendanceDay(day: string): Promise<{ rows: AttRow[]; setUp: boolean }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new UserError('Pick a date.');
  const people = await prisma.person.findMany({ where: { deletedAt: null, status: 'ACTIVE' }, orderBy: { name: 'asc' }, select: { id: true, name: true, designation: true } });
  const month = day.slice(0, 7) + '-01';
  try {
    const [d, m] = await Promise.all([
      prisma.$queryRaw<{ person_id: number; status: string; in_time: string | null; out_time: string | null; ot_hours: number; remark: string | null }[]>(Prisma.sql`SELECT person_id, status, to_char(in_time,'HH24:MI') AS in_time, to_char(out_time,'HH24:MI') AS out_time, ot_hours::float AS ot_hours, remark FROM attendance_days WHERE day = ${day}::date`),
      prisma.$queryRaw<{ person_id: number; ot: number; days: number }[]>(Prisma.sql`SELECT person_id, COALESCE(SUM(ot_hours),0)::float AS ot, COUNT(*) FILTER (WHERE status IN ('PRESENT','HALF_DAY'))::int AS days FROM attendance_days WHERE day >= ${month}::date AND day < (${month}::date + interval '1 month') GROUP BY person_id`),
    ]);
    const D = new Map(d.map((x) => [x.person_id, x]));
    const M = new Map(m.map((x) => [x.person_id, x]));
    return {
      setUp: true,
      rows: people.map((p) => ({ personId: p.id, name: p.name, designation: p.designation, status: D.get(p.id)?.status ?? null, inTime: D.get(p.id)?.in_time ?? null, outTime: D.get(p.id)?.out_time ?? null, otHours: D.get(p.id)?.ot_hours ?? 0, remark: D.get(p.id)?.remark ?? null, monthOt: M.get(p.id)?.ot ?? 0, monthDays: M.get(p.id)?.days ?? 0 })),
    };
  } catch {
    return { setUp: false, rows: people.map((p) => ({ personId: p.id, name: p.name, designation: p.designation, status: null, inTime: null, outTime: null, otHours: 0, remark: null, monthOt: 0, monthDays: 0 })) };
  }
}

export async function saveAttendance(i: Record<string, string>, user: AuthUser): Promise<string> {
  const personId = Number(i.personId) || 0;
  const day = String(i.day ?? '');
  if (!personId || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new UserError('Person and date are needed.');
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  if (day > today) throw new UserError('Attendance cannot be entered for a future date.');
  const status = (ATT_STATUS as readonly string[]).includes(i.status) ? i.status : 'PRESENT';
  const t = (v: string | undefined) => (v && /^\d{2}:\d{2}$/.test(v) ? v : null);
  const ot = Math.max(0, Math.min(24, Number(i.otHours) || 0));
  const remark = (i.remark ?? '').trim().slice(0, 300) || null;
  try {
    await prisma.$executeRaw(Prisma.sql`INSERT INTO attendance_days (person_id, day, status, in_time, out_time, ot_hours, remark, entered_by)
      VALUES (${personId}, ${day}::date, ${status}, ${t(i.inTime)}::time, ${t(i.outTime)}::time, ${ot}, ${remark}, ${user.name ?? user.username})
      ON CONFLICT (person_id, day) DO UPDATE SET status = EXCLUDED.status, in_time = EXCLUDED.in_time, out_time = EXCLUDED.out_time, ot_hours = EXCLUDED.ot_hours, remark = EXCLUDED.remark, entered_by = EXCLUDED.entered_by, updated_at = now()`);
  } catch {
    throw new UserError('Attendance is not set up on the server yet (migration 20261204170000_attendance_days).');
  }
  await prisma.editLog.create({ data: { tableName: 'attendance_days', recordId: personId, fieldName: day, oldValue: null, newValue: `${status} ${t(i.inTime) ?? ''}-${t(i.outTime) ?? ''} OT ${ot}h${remark ? ` · ${remark}` : ''}`, ...auditUser(user) } });
  return 'Attendance saved.';
}
