import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { emailList } from '@/lib/admin/vault';
import { logEdit } from '@/modules/registers/server/parse';
import { REMINDER_SETTING_DEFAULTS, validSendTime } from '@/lib/controls/pendingReminder';

/** Defaults used only while the admin_settings row is missing (migration not applied); the migration seeds the same. */
const DEFAULTS: Record<string, string> = {
  // Minmoy 08-12-2026: no automatic logout – a user stays signed in until they log out (0 = off).
  IDLE_LOGOUT_MIN: '0',
  IDLE_WARN_MIN: '25',
  USAGE_IDLE_AFTER_MIN: '2',
  USAGE_HEARTBEAT_SEC: '60',
  WORKING_DAYS: '1,2,3,4,5,6',
  VAULT_OWNER_EMAILS: 'puja.agarwal@laserpowerinfra.com',
  TWO_STEP_ENFORCED: 'false',
  ASSET_VALUE_THRESHOLD_RS: '',
  ASSET_REPAIR_REPLACE_PCT: '50',
  ASSET_BREAKDOWN_HOURS_FLAG: '48',
  ASSET_VERIFY_INTERVAL_DAYS: '365',
  CAPEX_APPROVER1_EMAIL: 'puja.agarwal@laserpowerinfra.com',
  CAPEX_APPROVER2_EMAIL: '',
  DISPOSAL_APPROVER_EMAILS: 'puja.agarwal@laserpowerinfra.com',
  VENDOR_REQUIRED_DOCS: 'GST,PAN',
  VENDOR_DOCS_GRACE_DAYS: '30',
  ...REMINDER_SETTING_DEFAULTS,
};

/** Settings only the vault owner may change (so another admin cannot add himself to the vault). */
const VAULT_ONLY = new Set(['VAULT_OWNER_EMAILS']);

export async function getSettings(): Promise<Record<string, string>> {
  const rows = await prisma.adminSetting.findMany().catch(() => []);
  return { ...DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
}

export const numSetting = (s: Record<string, string>, key: string): number | null => {
  const v = String(s[key] ?? '').trim();
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export async function listSettings() {
  const rows = await prisma.adminSetting.findMany({ orderBy: { key: 'asc' } });
  return rows.map((r) => ({ key: r.key, value: r.value, label: r.label, pending: r.pending, updatedByName: r.updatedByName, updatedAt: r.updatedAt.toISOString() }));
}

/** The user's login email (or username when it is an email). */
export async function userEmail(userId: number): Promise<string> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, username: true } });
  return (u?.email ?? u?.username ?? '').toLowerCase();
}

export async function isVaultOwner(user: { id: number; role: string } | null): Promise<boolean> {
  if (!user || !isAdminRole(user.role)) return false;
  const [s, email] = await Promise.all([getSettings(), userEmail(user.id)]);
  return !!email && emailList(s.VAULT_OWNER_EMAILS).includes(email);
}

export async function setSetting(key: string, value: unknown, user: AuthUser) {
  const k = String(key ?? '');
  const row = await prisma.adminSetting.findUnique({ where: { key: k } });
  if (!row) throw new UserError('Unknown setting.');
  if (VAULT_ONLY.has(k) && !(await isVaultOwner(user))) throw new UserError('Only the vault owner (Puja) can change this setting.');
  const v = String(value ?? '').trim().slice(0, 500);
  if (k === 'VAULT_OWNER_EMAILS' && !emailList(v).length) throw new UserError('Give at least one vault owner email.');
  if (/_MIN$|_SEC$|_DAYS$|_PCT$|_RS$|_FLAG$/.test(k) && v && !Number.isFinite(Number(v))) throw new UserError('This setting must be a number.');
  if (k === 'PENDING_REMIND_SEND_TIME' && !validSendTime(v)) throw new UserError('Send time as HH:MM (24 h, IST).');
  if (k === 'PENDING_REMIND_ENABLED' && !/^(true|false)$/i.test(v)) throw new UserError('Give true or false.');
  if (k === 'IDLE_LOGOUT_MIN' && v && Number(v) !== 0 && Number(v) < 5) throw new UserError('Auto logout: 0 (off) or at least 5 minutes.');
  await prisma.$transaction(async (tx) => {
    await tx.adminSetting.update({ where: { key: k }, data: { value: v, pending: false, updatedByName: user.name } });
    await logEdit(tx, user, 'admin_settings', 0, k, row.value, v);
  });
}
