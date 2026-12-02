import 'server-only';
import type { Prisma } from '@prisma/client';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { toNum } from '@/lib/bom/parse';

// Small input parsers shared by the galvanising lot / zinc, customer, contractor quality and machine
// breakdown screens (Puja 01-12-2026).

export type Input = Record<string, unknown>;
export const obj = (v: unknown): Input => (v && typeof v === 'object' ? (v as Input) : {});

export const str = (v: unknown, max = 200) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};
export const reqStr = (v: unknown, label: string, max = 200) => {
  const s = str(v, max);
  if (!s) throw new UserError(`${label} is required.`);
  return s;
};
export const isoDate = (v: unknown) => {
  const s = String(v ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;
};
export const reqDate = (v: unknown, label: string) => {
  const s = isoDate(v);
  if (!s) throw new UserError(`${label} is required (yyyy-mm-dd).`);
  return new Date(`${s}T00:00:00Z`);
};
export const optNum = (v: unknown, label: string, { min = 0, max = 1e9, allowNegative = false } = {}) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = toNum(v);
  if (n === null || !Number.isFinite(n) || (!allowNegative && n < min) || n > max) throw new UserError(`${label} must be a number${allowNegative ? '' : ` from ${min}`} up to ${max}.`);
  return n;
};
export const reqNum = (v: unknown, label: string, opts: { min?: number; max?: number; allowNegative?: boolean } = {}) => {
  const n = optNum(v, label, opts);
  if (n === null) throw new UserError(`${label} is required.`);
  return n;
};
export const optInt = (v: unknown, label: string, max = 1_000_000) => {
  const n = optNum(v, label, { max });
  if (n !== null && !Number.isInteger(n)) throw new UserError(`${label} must be a whole number.`);
  return n;
};
export const d10 = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export const numOf = (v: { toNumber(): number } | number | null | undefined) => (v === null || v === undefined ? null : typeof v === 'number' ? v : v.toNumber());

/** One edit_logs row. */
export const logEdit = (tx: Prisma.TransactionClient, user: AuthUser, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
  tx.editLog.create({
    data: {
      tableName,
      recordId,
      fieldName,
      oldValue: oldValue === null || oldValue === undefined ? null : typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue),
      newValue: newValue === null || newValue === undefined ? null : typeof newValue === 'string' ? newValue : JSON.stringify(newValue),
      ...auditUser(user),
    },
  });
