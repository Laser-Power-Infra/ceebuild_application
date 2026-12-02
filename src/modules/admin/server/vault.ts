import 'server-only';
import { headers } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { decryptSecret, encryptSecret, last4, maskSecret, vaultKeyFromEnv, VaultKeyMissing } from '@/lib/admin/vault';
import { d10, isoDate, logEdit, numOf, obj, optNum, str } from '@/modules/registers/server/parse';
import { isVaultOwner } from './settings';

// Digital assets & access master (Puja only, spec 7D) and Integrations (API keys, monthly caps).
// Passwords / keys live ONLY in *_enc columns (AES-256-GCM, VAULT_KEY). Lists never select them; the
// edit log records "set / changed", never the value; reveal is vault-owner only and logged.

export const DIGITAL_CATEGORIES = ['WEBSITE', 'DOMAIN', 'HOSTING', 'DNS', 'EMAIL_DOMAIN', 'APP_LINK', 'SOCIAL', 'B2B', 'PORTAL', 'API_KEY', 'OTHER'] as const;

async function assertOwner(user: AuthUser) {
  if (!(await isVaultOwner(user))) throw new UserError('Only the vault owner (Puja) can open the digital assets & access master.');
}
const key = () => {
  try {
    return vaultKeyFromEnv();
  } catch (e) {
    if (e instanceof VaultKeyMissing) throw new UserError(e.message);
    throw e;
  }
};

export async function listDigitalAssets(user: AuthUser) {
  await assertOwner(user);
  const [rows, people, reveals] = await Promise.all([
    prisma.digitalAsset.findMany({ where: { deletedAt: null }, orderBy: [{ category: 'asc' }, { name: 'asc' }], omit: { passwordEnc: true } }),
    prisma.person.findMany({ where: { deletedAt: null }, select: { id: true, name: true, status: true }, orderBy: { name: 'asc' } }),
    prisma.vaultRevealLog.findMany({ orderBy: { id: 'desc' }, take: 50 }),
  ]);
  const hasPw = new Set((await prisma.digitalAsset.findMany({ where: { deletedAt: null, passwordEnc: { not: null } }, select: { id: true } })).map((r) => r.id));
  const names = new Map(rows.map((r) => [r.id, r.name]));
  return {
    keyConfigured: !!process.env.VAULT_KEY,
    people,
    rows: rows.map((r) => ({
      ...r,
      renewalCostRs: numOf(r.renewalCostRs),
      expiryDate: d10(r.expiryDate),
      renewalDate: d10(r.renewalDate),
      passwordSetAt: r.passwordSetAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      deletedAt: null,
      password: maskSecret(hasPw.has(r.id)),
      hasPassword: hasPw.has(r.id),
    })),
    reveals: reveals.map((v) => ({ id: v.id, asset: names.get(v.assetId) ?? `#${v.assetId}`, userName: v.userName, at: v.revealedAt.toISOString() })),
  };
}

const FIELDS = ['category', 'name', 'link', 'loginId', 'accountOwner', 'admins', 'twofaPhone', 'twofaEmail', 'recoveryInfo', 'registrar', 'hosting', 'dnsProvider', 'remarks'] as const;

export async function saveDigitalAsset(input: unknown, user: AuthUser) {
  await assertOwner(user);
  const o = obj(input);
  const id = Number(o.id) || null;
  const category = String(o.category ?? '');
  if (!(DIGITAL_CATEGORIES as readonly string[]).includes(category)) throw new UserError('Choose the category.');
  const name = str(o.name, 200);
  if (!name) throw new UserError('Give the account / asset name.');
  const data: Record<string, unknown> = {};
  for (const f of FIELDS) data[f] = f === 'category' ? category : f === 'name' ? name : str(o[f], 1000);
  const exp = isoDate(o.expiryDate);
  const ren = isoDate(o.renewalDate);
  data.expiryDate = exp ? new Date(`${exp}T00:00:00Z`) : null;
  data.renewalDate = ren ? new Date(`${ren}T00:00:00Z`) : null;
  data.renewalCostRs = optNum(o.renewalCostRs, 'Renewal cost');
  data.autoRenew = o.autoRenew === true || o.autoRenew === 'true';
  data.ownerPersonId = Number(o.ownerPersonId) || null;
  data.adminPersonIds = Array.isArray(o.adminPersonIds) ? o.adminPersonIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  const pw = typeof o.password === 'string' && o.password !== '' ? o.password.slice(0, 500) : null;
  if (pw) {
    data.passwordEnc = encryptSecret(pw, key());
    data.passwordSetAt = new Date();
    data.passwordChangeDue = false;
  }

  return prisma.$transaction(async (tx) => {
    if (id) {
      const before = await tx.digitalAsset.findUnique({ where: { id }, omit: { passwordEnc: true } });
      if (!before || before.deletedAt) throw new UserError('Not found.');
      await tx.digitalAsset.update({ where: { id }, data });
      for (const f of [...FIELDS, 'ownerPersonId', 'autoRenew'] as const) {
        const a = (before as Record<string, unknown>)[f] ?? null;
        const b = data[f] ?? null;
        if (String(a) !== String(b)) await logEdit(tx, user, 'digital_assets', id, f, a, b);
      }
      if (pw) await logEdit(tx, user, 'digital_assets', id, 'password', 'hidden', 'changed (encrypted)');
      return id;
    }
    const row = await tx.digitalAsset.create({ data: { ...(data as object), category, name, createdByName: user.name } as never });
    await logEdit(tx, user, 'digital_assets', row.id, 'ALL_FIELDS', 'NONE (New Record)', { category, name, password: pw ? 'set (encrypted)' : 'not set' });
    return row.id;
  });
}

export async function deleteDigitalAsset(id: number, user: AuthUser) {
  await assertOwner(user);
  await prisma.$transaction(async (tx) => {
    await tx.digitalAsset.update({ where: { id }, data: { deletedAt: new Date() } });
    await logEdit(tx, user, 'digital_assets', id, 'deleted_at', null, 'soft deleted');
  });
}

/** Reveal a password: vault owner only, every reveal logged (vault_reveal_log + edit_logs). */
export async function revealPassword(id: number, user: AuthUser) {
  await assertOwner(user);
  const row = await prisma.digitalAsset.findUnique({ where: { id }, select: { passwordEnc: true, deletedAt: true, name: true } });
  if (!row || row.deletedAt) throw new UserError('Not found.');
  if (!row.passwordEnc) throw new UserError('No password stored.');
  const plain = decryptSecret(row.passwordEnc, key());
  const h = await headers();
  const ip = (h.get('x-forwarded-for') ?? '').split(',')[0].trim() || h.get('x-real-ip') || null;
  await prisma.$transaction(async (tx) => {
    await tx.vaultRevealLog.create({ data: { assetId: id, userId: user.id, userName: user.name, ip } });
    await logEdit(tx, user, 'digital_assets', id, 'password_revealed', null, `revealed by ${user.name}`);
  });
  return plain;
}

/** Export rows (CSV) – never with a password column. */
export async function exportDigitalAssets(user: AuthUser) {
  const { rows } = await listDigitalAssets(user);
  const cols = ['category', 'name', 'link', 'loginId', 'accountOwner', 'admins', 'twofaPhone', 'twofaEmail', 'registrar', 'hosting', 'dnsProvider', 'expiryDate', 'renewalDate', 'renewalCostRs', 'autoRenew', 'passwordChangeDue', 'remarks'] as const;
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc((r as Record<string, unknown>)[c])).join(','))].join('\n');
}

// ---------- integrations (API keys; Admin; never revealed – only replaced)
export async function listIntegrations() {
  const rows = await prisma.integrationKey.findMany({ orderBy: { id: 'asc' }, omit: { keyEnc: true } });
  const withKey = new Set((await prisma.integrationKey.findMany({ where: { keyEnc: { not: null } }, select: { id: true } })).map((r) => r.id));
  const month = new Date().toISOString().slice(0, 7);
  return {
    keyConfigured: !!process.env.VAULT_KEY,
    rows: rows.map((r) => {
      const spend = r.spendMonth === month ? numOf(r.spendMonthRs) ?? 0 : 0;
      const cap = numOf(r.monthlyCapRs);
      const alert = numOf(r.alertPct) ?? 80;
      return {
        id: r.id,
        provider: r.provider,
        label: r.label,
        key: maskSecret(withKey.has(r.id), r.keyLast4),
        hasKey: withKey.has(r.id),
        monthlyCapRs: cap,
        alertPct: alert,
        spendMonthRs: spend,
        capState: cap === null ? 'NO_CAP' : spend >= cap ? 'OVER' : spend >= (cap * alert) / 100 ? 'ALERT' : 'OK',
        active: r.active,
        remarks: r.remarks,
        updatedByName: r.updatedByName,
        updatedAt: r.updatedAt.toISOString(),
      };
    }),
  };
}

export async function saveIntegration(input: unknown, user: AuthUser) {
  const o = obj(input);
  const id = Number(o.id);
  const before = await prisma.integrationKey.findUnique({ where: { id }, omit: { keyEnc: true } });
  if (!before) throw new UserError('Not found.');
  const data: Record<string, unknown> = {
    monthlyCapRs: optNum(o.monthlyCapRs, 'Monthly cap'),
    alertPct: optNum(o.alertPct, 'Alert %', { max: 100 }) ?? 80,
    active: o.active === true || o.active === 'true',
    remarks: str(o.remarks, 500),
    updatedByName: user.name,
  };
  const apiKey = typeof o.apiKey === 'string' ? o.apiKey.trim() : '';
  if (apiKey) {
    data.keyEnc = encryptSecret(apiKey, key());
    data.keyLast4 = last4(apiKey);
  }
  if (data.active && !apiKey && !(await prisma.integrationKey.count({ where: { id, keyEnc: { not: null } } }))) throw new UserError('Store the API key before switching it on.');
  await prisma.$transaction(async (tx) => {
    await tx.integrationKey.update({ where: { id }, data });
    for (const f of ['monthlyCapRs', 'alertPct', 'active', 'remarks'] as const) {
      const a = (before as Record<string, unknown>)[f];
      const b = data[f];
      if (String(a ?? '') !== String(b ?? '')) await logEdit(tx, user, 'integration_keys', id, f, a === null || a === undefined ? null : String(a), b === null || b === undefined ? null : String(b));
    }
    if (apiKey) await logEdit(tx, user, 'integration_keys', id, 'api_key', before.keyLast4 ? `…${before.keyLast4}` : 'not set', 'changed (encrypted)');
  });
}

/**
 * For other modules (Ask Ceebuild, posters, WhatsApp): the decrypted key of an ACTIVE integration and its
 * cap state, or null. Never log or return it to the browser. Callers must refuse when capState is OVER and
 * record their spend with addIntegrationSpend().
 */
export async function getIntegrationKey(provider: string): Promise<{ key: string; capState: 'OK' | 'ALERT' | 'OVER' | 'NO_CAP' } | null> {
  const r = await prisma.integrationKey.findUnique({ where: { provider } });
  if (!r?.active || !r.keyEnc) return null;
  const month = new Date().toISOString().slice(0, 7);
  const spend = r.spendMonth === month ? numOf(r.spendMonthRs) ?? 0 : 0;
  const cap = numOf(r.monthlyCapRs);
  const capState = cap === null ? 'NO_CAP' : spend >= cap ? 'OVER' : spend >= (cap * (numOf(r.alertPct) ?? 80)) / 100 ? 'ALERT' : 'OK';
  return { key: decryptSecret(r.keyEnc, vaultKeyFromEnv()), capState };
}

export async function addIntegrationSpend(provider: string, rs: number) {
  const month = new Date().toISOString().slice(0, 7);
  await prisma.$executeRaw`UPDATE integration_keys SET spend_month_rs = CASE WHEN spend_month = ${month} THEN spend_month_rs ELSE 0 END + ${rs}, spend_month = ${month} WHERE provider = ${provider}`;
}
