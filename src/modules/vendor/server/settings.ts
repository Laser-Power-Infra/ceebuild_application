import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { getNotifySettings } from './master';

const clip = (v: unknown, max = 500) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};
const emails = (v: unknown, label: string) => {
  const s = clip(v);
  if (!s) return null;
  const list = s.split(/[;,\s]+/).filter(Boolean);
  const bad = list.filter((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad.length) throw new UserError(`${label}: not an e-mail address: ${bad.join(', ')}`);
  return list.join(', ');
};

/** Client-safe view of the settings (Admin screen). */
export async function notifySettingsView() {
  const s = await getNotifySettings();
  return {
    enabled: s.enabled,
    envOn: String(process.env.VENDOR_NOTIFY ?? '').toLowerCase() === 'on',
    waConfigured: !!(process.env.WHATSAPP_BUSINESS_TOKEN && process.env.WHATSAPP_BUSINESS_PHONE_ID) || !!String(process.env.EVOLUTION_API_KEY ?? '').trim(),
    /** Which WhatsApp route the notices use (fix 05-12-2026). */
    waChannel: process.env.WHATSAPP_BUSINESS_TOKEN && process.env.WHATSAPP_BUSINESS_PHONE_ID ? 'WhatsApp Business' : String(process.env.EVOLUTION_API_KEY ?? '').trim() ? 'office WhatsApp (Evolution)' : null,
    fromEmail: s.fromEmail,
    purchaseCc: s.purchaseCc,
    gmCc: s.gmCc,
    accountsEmail: s.accountsEmail,
    defaultTolPlusMinMm: s.defaultTolPlusMinMm,
    defaultTolPlusMaxMm: s.defaultTolPlusMaxMm,
    qtyTolPct: s.qtyTolPct,
    underweightPct: s.underweightPct,
    reminderHours: s.reminderHours,
    waTemplate: s.waTemplate,
    waReminderTemplate: s.waReminderTemplate,
    waLang: s.waLang,
    publicBaseUrl: s.publicBaseUrl,
    updatedByName: s.updatedByName,
  };
}
export type NotifySettingsView = Awaited<ReturnType<typeof notifySettingsView>>;

/** Admin: every changed value goes to edit_logs. */
export async function updateNotifySettings(input: Record<string, unknown>, user: AuthUser) {
  const before = await getNotifySettings();
  const data: Record<string, unknown> = {};
  if ('enabled' in input) data.enabled = input.enabled === true;
  for (const k of ['purchaseCc', 'gmCc', 'accountsEmail', 'fromEmail'] as const) if (k in input) data[k] = emails(input[k], k);
  for (const k of ['waTemplate', 'waReminderTemplate', 'waLang'] as const) if (k in input) data[k] = clip(input[k], 100) ?? before[k];
  if ('publicBaseUrl' in input) {
    const u = clip(input.publicBaseUrl, 200);
    if (u && !/^https:\/\/[^\s/]+/.test(u)) throw new UserError('Public link base must start with https://');
    data.publicBaseUrl = u;
  }
  for (const [k, min, max] of [
    ['defaultTolPlusMinMm', 0, 500],
    ['defaultTolPlusMaxMm', 0, 500],
    ['reminderHours', 1, 720],
  ] as const) {
    if (!(k in input)) continue;
    const n = Number(input[k]);
    if (!Number.isInteger(n) || n < min || n > max) throw new UserError(`${k} must be a whole number from ${min} to ${max}.`);
    data[k] = n;
  }
  for (const k of ['qtyTolPct', 'underweightPct'] as const) {
    if (!(k in input)) continue;
    const n = Number(input[k]);
    if (!Number.isFinite(n) || n < 0 || n > 50) throw new UserError(`${k} must be between 0 and 50.`);
    data[k] = n;
  }
  await prisma.$transaction(async (tx) => {
    await tx.vendorNotifySettings.update({ where: { id: 1 }, data: { ...data, updatedByName: user.name } as Prisma.VendorNotifySettingsUpdateInput });
    const b = before as unknown as Record<string, unknown>;
    for (const k of Object.keys(data)) {
      if (String(b[k] ?? '') === String(data[k] ?? '')) continue;
      await tx.editLog.create({ data: { tableName: 'vendor_notify_settings', recordId: 1, fieldName: k, oldValue: b[k] === null || b[k] === undefined ? null : String(b[k]), newValue: data[k] === null ? null : String(data[k]), ...auditUser(user) } });
    }
  });
  return notifySettingsView();
}
