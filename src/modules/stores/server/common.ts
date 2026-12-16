import 'server-only';
import { Prisma } from '@prisma/client';
import { staffHours } from '@/lib/rm/stockCheckMsg';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { sendWhatsApp } from '@/lib/whatsapp';
import { outboxStatusFor } from '@/lib/stores/inward';
import { wipNameForFactory, wipNamePos } from '@/lib/stores/wip';
import { worksOrderNo } from '@/lib/orders/worksOrder';

export type Tx = Prisma.TransactionClient;
export type Db = Tx | typeof prisma;

export const num = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? null : Number(v));
export const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export const str = (v: unknown, max = 500) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};
export function reqStr(v: unknown, label: string, max = 500) {
  const s = str(v, max);
  if (!s) throw new UserError(`${label} is required.`);
  return s;
}
export function optNum(v: unknown, label: string, min = -1e12, max = 1e12): number | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n) || n < min || n > max) throw new UserError(`${label}: not a valid number.`);
  return n;
}
export function reqNum(v: unknown, label: string, min = -1e12, max = 1e12): number {
  const n = optNum(v, label, min, max);
  if (n === null) throw new UserError(`${label} is required.`);
  return n;
}
export function optInt(v: unknown, label: string, min = 0, max = 1e9): number | null {
  const n = optNum(v, label, min, max);
  if (n !== null && !Number.isInteger(n)) throw new UserError(`${label} must be a whole number.`);
  return n;
}
export function reqDate(v: unknown, label: string): Date {
  const s = String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new UserError(`${label} is required (yyyy-mm-dd).`);
  return new Date(s + 'T00:00:00Z');
}
export const optDate = (v: unknown, label: string) => (String(v ?? '').trim() ? reqDate(v, label) : null);

export function audit(db: Db, user: AuthUser | { name: string }, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  const who = 'id' in user ? auditUser(user as AuthUser) : { userName: user.name };
  return db.editLog.create({ data: { tableName, recordId, fieldName, oldValue: s(oldValue), newValue: s(newValue), ...who } });
}

/** Stores settings (single row id 1, created by the migration, re-created if missing). */
export async function getStoresSettings(db: Db = prisma) {
  const s = await db.storesSettings.findUnique({ where: { id: 1 } });
  return s ?? (await prisma.storesSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} }));
}
export type StoresSettingsRow = Awaited<ReturnType<typeof getStoresSettings>>;

/** Admin: settings change, every changed field in edit_logs. */
export async function updateStoresSettings(input: Record<string, unknown>, user: AuthUser) {
  const before = await getStoresSettings();
  const data: Prisma.StoresSettingsUpdateInput = {};
  const bool = (k: string) => input[k] === 'on' || input[k] === true || input[k] === 'true';
  data.receiptNoteAutoSend = bool('receiptNoteAutoSend');
  data.scrapVoiceAutoSend = bool('scrapVoiceAutoSend');
  // Puja 11-12-2026: no switch for reading mill TCs – always on, read on upload (stores_settings.tc_ai_enabled unused).
  data.scrapReadyThresholdKg = reqNum(input.scrapReadyThresholdKg, 'Scrap threshold (kg)', 1, 1e7);
  data.scrapVoiceWeekday = optInt(input.scrapVoiceWeekday, 'Voice note weekday', 0, 6) ?? 6;
  data.ownVehicleCapacityKg = reqNum(input.ownVehicleCapacityKg, 'Own vehicle capacity (kg)', 1, 1e6);
  data.weighbridgeTolPct = reqNum(input.weighbridgeTolPct, 'Weighbridge tolerance %', 0, 50);
  data.galvZincFallbackPct = optNum(input.galvZincFallbackPct, 'Zinc fallback %', 0, 50);
  data.mdWhatsapp = str(input.mdWhatsapp, 30);
  data.mdName = str(input.mdName, 100) ?? before.mdName;
  data.tcDefaultGrade = str(input.tcDefaultGrade, 20) ?? before.tcDefaultGrade;
  data.updatedByName = user.name;
  data.updatedAt = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.storesSettings.update({ where: { id: 1 }, data });
    const b = before as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(data)) {
      if (k === 'updatedAt' || k === 'updatedByName') continue;
      if (String(b[k] ?? '') === String(v ?? '')) continue;
      await audit(tx, user, 'stores_settings', 1, k, b[k], v);
    }
  });
}

/**
 * Store item names as the factory sees them (rule 241, Puja 11-12-2026): an old WIP / FG item name "(PO <po no.>)" shows
 * the works order no. "(WO-29)" instead – one read of the orders; other names unchanged.
 */
export async function factoryItemNamer(names: string[]): Promise<(name: string) => string> {
  const pos = wipNamePos(names);
  if (!pos.length) return (n) => n;
  const orders = await prisma.order.findMany({ where: { poNumber: { in: pos } }, select: { id: true, poNumber: true } }).catch(() => []);
  const wo = new Map(orders.map((o) => [o.poNumber.toUpperCase(), worksOrderNo(o.id)]));
  return (n) => wipNameForFactory(n, (po) => wo.get(po.toUpperCase()));
}

/** Client / party / project names that must never reach a vendor (customer master + the orders' names). */
export async function forbiddenNames(orderIds: number[]): Promise<string[]> {
  const [orders, customers] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { poNumber: true, client: true, endClient: true, project: true, docket: { select: { partyName: true } } } }),
    prisma.partyMaster.findMany({ where: { partyTypes: { has: 'Customer' } }, select: { name: true, aliases: { select: { alias: true } } } }),
  ]);
  return [...orders.flatMap((o) => [o.client, o.endClient, o.project, o.docket?.partyName, o.poNumber]), ...customers.flatMap((c) => [c.name, ...c.aliases.map((a) => a.alias)])].filter((x): x is string => !!x && x.trim().length >= 4);
}

/** Queue one WhatsApp message (status from the auto-send flag; nothing is sent here). */
export async function queueWa(db: Db, m: { kind: string; to: string | null; toName: string | null; body: string; lang?: string; refTable: string; refId: number; autoSend: boolean; byName: string }) {
  return db.waOutbox.create({
    data: { kind: m.kind, toNumber: m.to, toName: m.toName, body: m.body, lang: m.lang ?? 'en', refTable: m.refTable, refId: m.refId, status: outboxStatusFor(m.autoSend, m.to), createdByName: m.byName },
  });
}

/**
 * Send QUEUED outbox messages through the existing WhatsApp helper (Evolution API). Only QUEUED rows –
 * HELD_AUTO_SEND_OFF rows are never sent. In development the flags stay OFF, so nothing goes out.
 */
export async function flushOutbox(limit = 20, key?: string | null) {
  const rows = await prisma.waOutbox.findMany({ where: { status: 'QUEUED', kind: { notIn: staffHours(new Date()) ? ['SCRAP_VOICE'] : ['SCRAP_VOICE', 'STOCK_CHECK', 'FACTORY_APPROVAL'] } }, orderBy: { id: 'asc' }, take: limit });
  const out: { id: number; ok: boolean; error?: string }[] = [];
  for (const r of rows) {
    try {
      const [res] = await sendWhatsApp([r.toNumber ?? ''], r.body, key);
      await prisma.waOutbox.update({ where: { id: r.id }, data: res?.ok ? { status: 'SENT', sentAt: new Date(), providerId: res.id ?? null } : { status: 'FAILED', error: res?.error ?? 'not sent' } });
      out.push({ id: r.id, ok: !!res?.ok, error: res?.error });
    } catch (e) {
      await prisma.waOutbox.update({ where: { id: r.id }, data: { status: 'FAILED', error: (e as Error).message.slice(0, 500) } });
      out.push({ id: r.id, ok: false, error: (e as Error).message });
    }
  }
  return out;
}

export async function listOutbox(kind?: string) {
  return prisma.waOutbox.findMany({ where: kind ? { kind } : {}, orderBy: { id: 'desc' }, take: 100 });
}
