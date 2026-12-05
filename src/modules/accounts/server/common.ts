import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { auditUser, type AuthUser } from '@/lib/auth/server';

// Shared helpers of the Accounts area: settings (acc_settings), edit_logs, FormData parsing.

export const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // IST day
export const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export const dec = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
export const asDate = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`) : null);

export type Settings = Record<string, { num: number | null; text: string | null; pending: boolean; label: string; unit: string | null; note: string | null }>;

export async function accSettings(): Promise<Settings> {
  const rows = await prisma.accSetting.findMany({ orderBy: { key: 'asc' } });
  return Object.fromEntries(rows.map((r) => [r.key, { num: dec(r.numValue), text: r.textValue, pending: r.pendingInput, label: r.label, unit: r.unit, note: r.note }]));
}
/** Numeric setting, `fallback` only when the row is missing entirely (pending rows return null). */
export const sNum = (s: Settings, key: string, fallback: number | null = null) => (key in s ? s[key].num : fallback);
export const sText = (s: Settings, key: string, fallback: string | null = null) => (key in s ? s[key].text : fallback);

export async function saveSetting(key: string, numValue: number | null, textValue: string | null, user: AuthUser) {
  const old = await prisma.accSetting.findUnique({ where: { key } });
  if (!old) throw new UserError(`Unknown setting ${key}.`);
  const pending = numValue === null && (textValue === null || textValue === '') ? old.pendingInput : false;
  await prisma.accSetting.update({ where: { key }, data: { numValue, textValue, pendingInput: pending, updatedByName: user.name, updatedAt: new Date() } });
  await logEdit('acc_settings', 0, key, { num: dec(old.numValue), text: old.textValue }, { num: numValue, text: textValue }, user);
}

export async function logEdit(table: string, id: number, field: string, oldValue: unknown, newValue: unknown, user: AuthUser) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  await prisma.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: s(oldValue), newValue: s(newValue), ...auditUser(user) } });
}
export const logCreate = (table: string, id: number, data: unknown, user: AuthUser) => logEdit(table, id, 'ALL_FIELDS', 'NONE (New Record)', data, user);

// ---- FormData parsing (untrusted)
export class Form {
  constructor(private fd: FormData) {}
  str(k: string, max = 500): string | null {
    const v = this.fd.get(k);
    const s = typeof v === 'string' ? v.trim().slice(0, max) : '';
    return s || null;
  }
  req(k: string, label = k, max = 500): string {
    const s = this.str(k, max);
    if (!s) throw new UserError(`${label} is required.`);
    return s;
  }
  num(k: string, label = k): number | null {
    const s = this.str(k);
    if (s === null) return null;
    const n = Number(s.replace(/[,\s]/g, ''));
    if (!Number.isFinite(n)) throw new UserError(`${label} must be a number.`);
    return n;
  }
  reqNum(k: string, label = k): number {
    const n = this.num(k, label);
    if (n === null) throw new UserError(`${label} is required.`);
    return n;
  }
  int(k: string, label = k): number | null {
    const n = this.num(k, label);
    return n === null ? null : Math.round(n);
  }
  id(k: string, label = k): number {
    const n = this.int(k, label);
    if (!n || n <= 0) throw new UserError(`${label} missing.`);
    return n;
  }
  date(k: string, label = k): Date | null {
    const s = this.str(k);
    if (!s) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new UserError(`${label} must be a date.`);
    return asDate(s);
  }
  reqDate(k: string, label = k): Date {
    const d = this.date(k, label);
    if (!d) throw new UserError(`${label} is required.`);
    return d;
  }
  oneOf<T extends string>(k: string, allowed: readonly T[], fallback?: T): T {
    const s = (this.str(k) ?? fallback ?? '').toUpperCase();
    if (!(allowed as readonly string[]).includes(s)) throw new UserError(`${k} must be one of ${allowed.join(', ')}.`);
    return s as T;
  }
  bool(k: string): boolean {
    const v = this.fd.get(k);
    return v === 'on' || v === 'true' || v === '1';
  }
  file(k: string): File | null {
    const v = this.fd.get(k);
    return v && typeof v === 'object' && 'arrayBuffer' in v && (v as File).size > 0 ? (v as File) : null;
  }
}

/** Order id from a PO number typed in a form (exact, else contains). */
export async function orderIdFromPo(po: string | null): Promise<number | null> {
  if (!po) return null;
  const exact = await prisma.order.findFirst({ where: { poNumber: po }, select: { id: true } });
  if (exact) return exact.id;
  const like = await prisma.order.findMany({ where: { poNumber: { contains: po, mode: 'insensitive' } }, select: { id: true }, take: 2 });
  if (like.length === 1) return like[0].id;
  throw new UserError(like.length ? `PO "${po}" matches several orders – type more of it.` : `No order with PO "${po}".`);
}
export async function orderLabels(ids: (number | null)[]): Promise<Map<number, { po: string; client: string | null }>> {
  const xs = [...new Set(ids.filter((x): x is number => !!x))];
  if (!xs.length) return new Map();
  const os = await prisma.order.findMany({ where: { id: { in: xs } }, select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, docket: { select: { partyName: true } } } });
  // Display label: Laser = State – project ref · PO dt (clientLabel).
  return new Map(os.map((o) => [o.id, { po: o.poNumber, client: orderClientLabel(o) }]));
}
