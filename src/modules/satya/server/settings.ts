import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { can } from '@/lib/auth/permissions';
import { isSatyaSettingKey, parseSatyaSettings, SATYA_SETTING_DEFS, validateSetting, type SatyaSettings } from '@/lib/satya/settings';

export interface SatyaSettingRow {
  key: string;
  value: string;
  label: string;
  pendingInput: boolean;
  note: string | null;
  updatedByName: string | null;
  updatedAt: string;
  money: boolean;
}

export async function getSatyaSettings(): Promise<SatyaSettings> {
  const rows = await prisma.satyaSetting.findMany().catch(() => []);
  return parseSatyaSettings(Object.fromEntries(rows.map((r) => [r.key, r.value])));
}

/** Rows for the settings panel; money settings hidden from roles without money.view. */
export async function listSatyaSettings(role: string): Promise<SatyaSettingRow[]> {
  const rows = await prisma.satyaSetting.findMany({ orderBy: { key: 'asc' } });
  return rows
    .map((r) => ({ key: r.key, value: r.value, label: r.label, pendingInput: r.pendingInput, note: r.note, updatedByName: r.updatedByName, updatedAt: r.updatedAt.toISOString(), money: isSatyaSettingKey(r.key) ? !!SATYA_SETTING_DEFS[r.key].money : false }))
    .filter((r) => !r.money || can(role, 'money.view'));
}

/** Admin: change one interim setting (logged; "pending input" cleared = Puja confirmed it). */
export async function saveSatyaSetting(keyIn: unknown, valueIn: unknown, confirm: boolean, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can change these settings.');
  if (!isSatyaSettingKey(keyIn)) throw new UserError('Unknown setting.');
  let value: string;
  try {
    value = validateSetting(keyIn, valueIn);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  const before = await prisma.satyaSetting.findUnique({ where: { key: keyIn } });
  await prisma.$transaction(async (tx) => {
    await tx.satyaSetting.upsert({
      where: { key: keyIn },
      create: { key: keyIn, value, label: keyIn, pendingInput: !confirm, updatedByName: user.name },
      update: { value, ...(confirm ? { pendingInput: false } : {}), updatedByName: user.name, updatedAt: new Date() },
    });
    await tx.editLog.create({ data: { tableName: 'satya_settings', recordId: 0, fieldName: keyIn, oldValue: before ? `${before.value}${before.pendingInput ? ' (pending input)' : ''}` : null, newValue: `${value}${confirm ? ' (confirmed)' : ''}`, ...auditUser(user) } });
  });
  return { key: keyIn, value };
}

/** Vehicle load (MT) per order: order setting, else the default. */
export async function vehicleLoads(orderIds: number[], defaultMt: number): Promise<Map<number, { mt: number; own: boolean }>> {
  const rows = orderIds.length ? await prisma.orderExecSetting.findMany({ where: { orderId: { in: orderIds } } }) : [];
  const own = new Map(rows.filter((r) => r.vehicleLoadMt !== null).map((r) => [r.orderId, r.vehicleLoadMt!.toNumber()]));
  return new Map(orderIds.map((id) => [id, own.has(id) ? { mt: own.get(id)!, own: true } : { mt: defaultMt, own: false }]));
}

/** Set (or clear with blank) an order's inspection vehicle load. Logged. */
export async function setOrderVehicleLoad(orderId: number, mtIn: unknown, user: AuthUser) {
  const s = String(mtIn ?? '').trim();
  const mt = s === '' ? null : Number(s);
  if (mt !== null && (!Number.isFinite(mt) || mt <= 0 || mt > 100)) throw new UserError('Vehicle load: MT between 0 and 100 (blank = default).');
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
  if (!o) throw new UserError('Order not found.');
  const before = await prisma.orderExecSetting.findUnique({ where: { orderId } });
  await prisma.$transaction(async (tx) => {
    await tx.orderExecSetting.upsert({ where: { orderId }, create: { orderId, vehicleLoadMt: mt, updatedByName: user.name }, update: { vehicleLoadMt: mt, updatedByName: user.name, updatedAt: new Date() } });
    await tx.editLog.create({ data: { tableName: 'order_exec_settings', recordId: orderId, fieldName: 'vehicle_load_mt', oldValue: before?.vehicleLoadMt?.toString() ?? null, newValue: mt === null ? null : String(mt), ...auditUser(user) } });
  });
  return { orderId, mt };
}
