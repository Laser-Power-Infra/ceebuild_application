import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { isAdminRole } from '@/lib/auth/session';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { interimIsException } from '@/lib/exceptions/rules';
import { listSatyaSettings, saveSatyaSetting } from '@/modules/satya/server/settings';

// Settings › Interim values (management 11-12-2026): the Factory summary settings (satya_settings) still marked
// "pending input" are interim. Each shows its value, why it is interim, who confirms it and a valid-till date
// (interim_values); Admin edits, Confirm clears "interim" (saveSatyaSetting confirm). Unconfirmed and expired (or no
// valid-till) = back in Exceptions to clear.

const sql = Prisma.sql;
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const txt = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max);

let ready = false;
export async function interimReady(): Promise<boolean> {
  if (ready) return true;
  const r = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('interim_values') IS NOT NULL AS ok`.catch(() => [{ ok: false }]);
  ready = !!r[0]?.ok;
  return ready;
}

export interface InterimValue {
  key: string;
  label: string;
  value: string;
  pendingInput: boolean;
  reason: string | null;
  confirmBy: string | null;
  validTill: string | null;
  updatedBy: string | null;
  updatedAt: string;
  /** Unconfirmed and expired / no valid-till: listed in Exceptions to clear. */
  exception: boolean;
}

export async function listInterimValues(role: string): Promise<InterimValue[]> {
  const [rows, metaRows] = await Promise.all([
    listSatyaSettings(role),
    (await interimReady()) ? prisma.$queryRaw<{ key: string; reason: string | null; confirm_by: string | null; valid_till: Date | null; updated_by_name: string | null }[]>(sql`SELECT key, reason, confirm_by, valid_till, updated_by_name FROM interim_values`) : [],
  ]);
  const meta = new Map(metaRows.map((m) => [m.key, m]));
  const today = istToday();
  return rows.map((r) => {
    const m = meta.get(r.key);
    const validTill = m?.valid_till ? m.valid_till.toISOString().slice(0, 10) : null;
    return { key: r.key, label: r.label, value: r.value, pendingInput: r.pendingInput, reason: m?.reason ?? null, confirmBy: m?.confirm_by ?? null, validTill, updatedBy: m?.updated_by_name ?? r.updatedByName, updatedAt: r.updatedAt, exception: interimIsException({ pendingInput: r.pendingInput, validTill }, today) };
  });
}

/** Admin: value + interim details; `confirm` = the value is confirmed (no longer interim). */
export async function saveInterimValue(i: Record<string, unknown>, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin edits interim values.');
  if (!(await interimReady())) throw new UserError('Interim values are not set up on the server yet (migration 20261218090000_exceptions_to_clear – set up by the app on its next start).');
  const key = txt(i.key, 60);
  const confirm = i.confirm === 'on' || i.confirm === true || i.confirm === 'true';
  const validTill = txt(i.validTill, 10);
  if (validTill && !/^\d{4}-\d{2}-\d{2}$/.test(validTill)) throw new UserError('Valid till must be a date.');
  if (!confirm && txt(i.reason).length < 5) throw new UserError('Give the reason the value is interim (5+ characters), or tick Confirm.');
  await saveSatyaSetting(key, i.value, confirm, user);
  const before = await prisma.$queryRaw<{ reason: string | null; confirm_by: string | null; valid_till: Date | null }[]>(sql`SELECT reason, confirm_by, valid_till FROM interim_values WHERE key = ${key}`);
  await prisma.$executeRaw(sql`INSERT INTO interim_values (key, reason, confirm_by, valid_till, updated_by_name, updated_at)
    VALUES (${key}, ${txt(i.reason, 500) || null}, ${txt(i.confirmBy, 100) || null}, ${validTill ? new Date(`${validTill}T00:00:00Z`) : null}, ${user.name}, now())
    ON CONFLICT (key) DO UPDATE SET reason = EXCLUDED.reason, confirm_by = EXCLUDED.confirm_by, valid_till = EXCLUDED.valid_till, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`);
  await prisma.editLog.create({ data: { tableName: 'interim_values', recordId: 0, fieldName: key, oldValue: before[0] ? JSON.stringify(before[0]) : null, newValue: JSON.stringify({ reason: txt(i.reason, 500), confirmBy: txt(i.confirmBy, 100), validTill, confirmed: confirm }), ...auditUser(user) } });
  return confirm ? `${key} confirmed – no longer interim.` : `${key} saved (interim till ${validTill || '–'}).`;
}
