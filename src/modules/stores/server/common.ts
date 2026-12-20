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
 * Send the queued WhatsApp messages of every trigger (Puja 20-12-2026, one outbox for the whole app): by the outbox rules
 * (src/lib/wa/outboxRules.ts) – staff hours (Mon–Sat 9–7, not holidays; Puja's number and urgent alerts any time),
 * never to the sending number, ONE combined message per person with the earlier items not yet done. HELD_AUTO_SEND_OFF
 * rows are never sent. Scrap voice notes keep their own job. All rows of one message get the same provider id.
 */
export async function flushOutbox(limit = 200, key?: string | null) {
  const { planFlush, digits } = await import('@/lib/wa/outboxRules');
  const rows = await prisma.waOutbox.findMany({ where: { status: { in: ['QUEUED', 'QUEUED_URGENT', 'HELD_HOURS'] }, kind: { not: 'SCRAP_VOICE' } }, orderBy: { id: 'asc' }, take: limit });
  if (!rows.length) return [];
  const [exec, satya] = await Promise.all([
    import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}) as Record<string, string>),
    import('@/modules/satya/server/settings').then((m) => m.getSatyaSettings()).catch(() => null),
  ]);
  const ex = exec as Record<string, string>;
  const fromNumbers = [ex.CUTTING_REVIEW_WA_FROM, process.env.WA_FROM_NUMBER].filter((x): x is string => !!x);
  const bossNumbers = [satya?.pujaMobile ?? undefined, ex.WA_BOSS_NUMBERS].filter((x): x is string => !!x).flatMap((x) => x.split(/[\s,;]+/));
  const numbers = [...new Set(rows.map((r) => r.toNumber ?? '').filter(Boolean))];
  const since = new Date(Date.now() - 7 * 86400_000);
  const sentBefore = await prisma.waOutbox.findMany({ where: { status: 'SENT', toNumber: { in: numbers }, sentAt: { gte: since }, kind: { not: 'SCRAP_VOICE' } }, select: { toNumber: true, body: true, refTable: true, refId: true }, orderBy: { id: 'asc' } });
  // An approval already decided is not "still pending".
  const apprIds = sentBefore.filter((r) => r.refTable === 'approval_requests' && r.refId).map((r) => r.refId!) as number[];
  const decided = new Set(apprIds.length ? (await prisma.approvalRequest.findMany({ where: { id: { in: apprIds }, status: { not: 'PENDING' } }, select: { id: true } }).catch(() => [])).map((x) => x.id) : []);
  const earlier = new Map<string, string[]>();
  for (const r of sentBefore) {
    if (r.refTable === 'approval_requests' && r.refId && decided.has(r.refId)) continue;
    if (/^Ceebuild app – \d+ new item/.test(r.body)) continue;
    const k = digits(r.toNumber);
    const list = earlier.get(k) ?? [];
    if (!list.includes(r.body)) list.push(r.body);
    earlier.set(k, list);
  }
  const plan = planFlush(
    rows.map((r) => ({ id: r.id, kind: r.kind, toNumber: r.toNumber, toName: r.toName, body: r.body, urgent: r.status === 'QUEUED_URGENT' })),
    earlier,
    { now: new Date(), holidays: ex.CUTTING_REVIEW_HOLIDAYS ?? '', fromNumbers, bossNumbers },
  );
  const out: { id: number; ok: boolean; error?: string }[] = [];
  for (const d of plan) {
    if ('hold' in d) {
      await prisma.waOutbox.updateMany({ where: { id: { in: d.hold.map((r) => r.id) }, status: { not: 'QUEUED_URGENT' } }, data: { status: 'HELD_HOURS', error: d.why } });
      continue;
    }
    if ('block' in d) {
      await prisma.waOutbox.updateMany({ where: { id: { in: d.block.map((r) => r.id) } }, data: { status: 'BLOCKED', error: d.why } });
      d.block.forEach((r) => out.push({ id: r.id, ok: false, error: d.why }));
      continue;
    }
    const ids = d.send.map((r) => r.id);
    try {
      const [res] = await sendWhatsApp([d.to], d.text, key);
      await prisma.waOutbox.updateMany({ where: { id: { in: ids } }, data: res?.ok ? { status: 'SENT', sentAt: new Date(), providerId: res.id ?? null, error: ids.length > 1 ? `sent together (${ids.length} items)` : null } : { status: 'FAILED', error: res?.error ?? 'not sent' } });
      ids.forEach((id) => out.push({ id, ok: !!res?.ok, error: res?.error }));
    } catch (e) {
      await prisma.waOutbox.updateMany({ where: { id: { in: ids } }, data: { status: 'FAILED', error: (e as Error).message.slice(0, 500) } });
      ids.forEach((id) => out.push({ id, ok: false, error: (e as Error).message }));
    }
  }
  return out;
}

export async function listOutbox(kind?: string, statuses?: string[]) {
  return prisma.waOutbox.findMany({ where: { ...(kind ? { kind } : {}), ...(statuses?.length ? { status: { in: statuses } } : {}) }, orderBy: { id: 'desc' }, take: 300 });
}

/** Admin › WhatsApp (Puja 20-12-2026): mark an outbox row done / release a held one / cancel – logged in edit_logs. */
export async function outboxAction(id: number, action: 'DONE' | 'RELEASE' | 'CANCEL' | 'RETRY', byName: string) {
  const row = await prisma.waOutbox.findUnique({ where: { id } });
  if (!row) throw new Error('Message not found.');
  const next = action === 'DONE' ? 'DONE' : action === 'CANCEL' ? 'CANCELLED' : 'QUEUED';
  if (action === 'DONE' && row.status !== 'SENT') throw new Error('Only a sent message can be marked done.');
  if ((action === 'RELEASE' || action === 'RETRY') && !['HELD_AUTO_SEND_OFF', 'HELD_HOURS', 'FAILED', 'BLOCKED'].includes(row.status)) throw new Error('Only held / failed messages can be sent again.');
  await prisma.waOutbox.update({ where: { id }, data: { status: next, error: action === 'DONE' ? row.error : null } });
  await prisma.editLog.create({ data: { tableName: 'wa_outbox', recordId: id, fieldName: 'status', oldValue: row.status, newValue: next, userName: byName } });
  return `Message #${id}: ${row.status} → ${next}.`;
}

export async function outboxSummary() {
  const g = await prisma.waOutbox.groupBy({ by: ['status'], _count: { _all: true } });
  return Object.fromEntries(g.map((x) => [x.status, x._count._all])) as Record<string, number>;
}
