import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { execSettings } from '@/modules/orderExec/server/common';
import { numSetting } from '@/lib/orderExec/settings';
import { compareWithRegister, dayPunches, parsePunchCsv, userKey, type DayPunch, type Punch } from '@/lib/attendance/biometric';

// Biometric punches (Puja 20-12-2026) – table biometric_punches (migration 20261227100000_biometric_cash_vouchers),
// guarded raw SQL so Attendance works before the migration. Punches come from the device export (upload on Attendance)
// or from n8n (/api/n8n/biometric-punches); the same user + time is stored once. A device user id maps to a person by
// the employee master emp code (00012 = 12). The manual register stays the record; biometric validates it.

export async function savePunches(punches: Punch[], source: string, by: string): Promise<{ added: number; total: number }> {
  const ok = punches.filter((p) => p.userId && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(p.at)).slice(0, 20000);
  let added = 0;
  try {
    for (let i = 0; i < ok.length; i += 500) {
      const part = ok.slice(i, i + 500);
      added += await prisma.$executeRaw(Prisma.sql`INSERT INTO biometric_punches (device_user_id, punched_at, device, source, created_by)
        VALUES ${Prisma.join(part.map((p) => Prisma.sql`(${p.userId}, ${p.at}::timestamp, ${p.device}, ${source}, ${by})`))}
        ON CONFLICT (device_user_id, punched_at) DO NOTHING`);
    }
  } catch {
    throw new UserError('Biometric is not set up on the server yet (migration 20261227100000_biometric_cash_vouchers is applied by itself when the app starts).');
  }
  return { added, total: ok.length };
}

export async function importPunchFile(text: string, user: AuthUser): Promise<string> {
  const r = parsePunchCsv(text);
  if (!r.punches.length) throw new UserError(`No punch could be read (${r.columns}; ${r.skipped} row(s) skipped).`);
  const s = await savePunches(r.punches, 'UPLOAD', user.name ?? user.username);
  await prisma.editLog.create({ data: { tableName: 'biometric_punches', recordId: 0, fieldName: 'upload', oldValue: null, newValue: `${s.added} new of ${s.total} punches (${r.columns}; ${r.skipped} skipped)`, ...auditUser(user) } });
  return `Biometric: ${s.added} new punch(es) saved of ${s.total} read${r.skipped ? `, ${r.skipped} row(s) not readable` : ''} (${r.columns}).`;
}

export interface BioDay {
  setUp: boolean;
  tolMin: number;
  byPerson: Map<number, { punch: DayPunch | null; issues: string[] }>;
  unmapped: DayPunch[];
  lastPunchAt: string | null;
}

/** Biometric for one day vs the manual register rows. */
export async function biometricForDay(day: string, reg: { personId: number; status: string | null; inTime: string | null; outTime: string | null }[]): Promise<BioDay> {
  const tolMin = numSetting(await execSettings(), 'BIOMETRIC_TOL_MIN');
  let rows: { user_id: string; at: string }[] = [];
  let last: { at: string | null }[] = [];
  try {
    [rows, last] = await Promise.all([
      prisma.$queryRaw<{ user_id: string; at: string }[]>(Prisma.sql`SELECT device_user_id AS user_id, to_char(punched_at, 'YYYY-MM-DD HH24:MI:SS') AS at FROM biometric_punches WHERE punched_at >= ${day}::date AND punched_at < ${day}::date + interval '1 day'`),
      prisma.$queryRaw<{ at: string | null }[]>(Prisma.sql`SELECT to_char(max(punched_at), 'DD-MM-YYYY HH24:MI') AS at FROM biometric_punches`),
    ]);
  } catch {
    return { setUp: false, tolMin, byPerson: new Map(), unmapped: [], lastPunchAt: null };
  }
  const punches = dayPunches(rows.map((r) => ({ userId: r.user_id, at: r.at })));
  const people = await prisma.person.findMany({ where: { id: { in: reg.map((r) => r.personId) } }, select: { id: true, empCode: true } });
  const code = new Map(people.map((p) => [p.id, p.empCode ? userKey(p.empCode) : null]));
  const used = new Set<string>();
  const byPerson = new Map<number, { punch: DayPunch | null; issues: string[] }>();
  const anyPunch = punches.size > 0;
  for (const r of reg) {
    const k = code.get(r.personId);
    const punch = k ? punches.get(k) ?? null : null;
    if (punch) used.add(punch.userId);
    // No punch file for the day at all = nothing to validate yet (not "absent").
    byPerson.set(r.personId, { punch, issues: anyPunch && k ? compareWithRegister(punch, r, tolMin) : [] });
  }
  return { setUp: true, tolMin, byPerson, unmapped: [...punches.values()].filter((p) => !used.has(p.userId)), lastPunchAt: last[0]?.at ?? null };
}
