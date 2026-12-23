import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { isAdminRole } from '@/lib/auth/session';

// Factory cash vouchers (Puja 20-12-2026: "cash voucher entry provision at factory level is missing to record cash
// expenses incurred"). Table factory_cash_vouchers (migration 20261227100000_biometric_cash_vouchers), guarded raw SQL.
// One line per cash payment: date (never future), paid to, head, amount, optional order (PO no.), remark. Never
// deleted – an Admin voids with a reason. Every save / void is in edit_logs. Accounts sees the same list.

export const CASH_HEADS = ['Labour / wages', 'Conveyance / local transport', 'Loading / unloading', 'Consumables', 'Repairs & maintenance', 'Food / tea', 'Freight / cartage', 'Electrical', 'Office / stationery', 'Other'] as const;

export interface CashVoucherRow { id: number; date: string; paidTo: string; head: string; amount: number; poNumber: string | null; remark: string | null; by: string | null; at: string; voided: string | null }

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export async function listCashVouchers(month: string): Promise<{ rows: CashVoucherRow[]; setUp: boolean }> {
  const m = /^\d{4}-\d{2}$/.test(month) ? month : today().slice(0, 7);
  try {
    const rows = await prisma.$queryRaw<{ id: number; d: string; paid_to: string; head: string; amount: number; po: string | null; remark: string | null; by: string | null; at: string; voided: string | null }[]>(Prisma.sql`
      SELECT v.id, to_char(v.voucher_date,'YYYY-MM-DD') AS d, v.paid_to, v.head, v.amount::float AS amount, o.po_number AS po, v.remark, v.created_by_name AS by,
             to_char(v.created_at AT TIME ZONE 'Asia/Kolkata','DD-MM-YYYY HH24:MI') AS at,
             CASE WHEN v.voided_at IS NULL THEN NULL ELSE concat('Void by ', v.voided_by, ': ', v.void_reason) END AS voided
      FROM factory_cash_vouchers v LEFT JOIN orders o ON o.id = v.order_id
      WHERE v.voucher_date >= ${`${m}-01`}::date AND v.voucher_date < ${`${m}-01`}::date + interval '1 month'
      ORDER BY v.voucher_date DESC, v.id DESC`);
    return { setUp: true, rows: rows.map((r) => ({ id: r.id, date: r.d, paidTo: r.paid_to, head: r.head, amount: r.amount, poNumber: r.po, remark: r.remark, by: r.by, at: r.at, voided: r.voided })) };
  } catch {
    return { setUp: false, rows: [] };
  }
}

export async function addCashVoucher(i: Record<string, string>, user: AuthUser): Promise<string> {
  const date = String(i.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new UserError('Voucher date is needed.');
  if (date > today()) throw new UserError('A cash voucher cannot be dated in the future.');
  const paidTo = String(i.paidTo ?? '').trim().slice(0, 200);
  if (!paidTo) throw new UserError('Paid to (person / shop) is needed.');
  const head = String(i.head ?? '').trim().slice(0, 100) || 'Other';
  const amount = Math.round(Number(i.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e9) throw new UserError('Amount must be above 0.');
  const remark = String(i.remark ?? '').trim().slice(0, 500) || null;
  if (head === 'Other' && !remark) throw new UserError('For head "Other" write what the cash was for in the remark.');
  let orderId: number | null = null;
  const po = String(i.po ?? '').trim();
  if (po) {
    const o = await prisma.order.findFirst({ where: { poNumber: { equals: po, mode: 'insensitive' } }, select: { id: true } });
    if (!o) throw new UserError(`No order with PO no. ${po} – leave it blank for a general factory expense.`);
    orderId = o.id;
  }
  let id = 0;
  try {
    const r = await prisma.$queryRaw<{ id: number }[]>(Prisma.sql`INSERT INTO factory_cash_vouchers (voucher_date, paid_to, head, amount, order_id, remark, created_by_id, created_by_name)
      VALUES (${date}::date, ${paidTo}, ${head}, ${amount}, ${orderId}, ${remark}, ${user.id}, ${user.name ?? user.username}) RETURNING id`);
    id = r[0].id;
  } catch {
    throw new UserError('Cash vouchers are not set up on the server yet (migration 20261227100000_biometric_cash_vouchers is applied by itself when the app starts).');
  }
  await prisma.editLog.create({ data: { tableName: 'factory_cash_vouchers', recordId: id, fieldName: 'create', oldValue: null, newValue: `${date} ₹${amount} to ${paidTo} – ${head}${po ? ` – PO ${po}` : ''}${remark ? ` – ${remark}` : ''}`, ...auditUser(user) } });
  return `Cash voucher #${id} saved: ₹${amount.toLocaleString('en-IN')} to ${paidTo}.`;
}

export async function voidCashVoucher(id: number, reason: string, user: AuthUser): Promise<string> {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can void a cash voucher.');
  const why = reason.trim();
  if (why.length < 3) throw new UserError('Write why the voucher is void.');
  const n = await prisma.$executeRaw(Prisma.sql`UPDATE factory_cash_vouchers SET voided_at = now(), voided_by = ${user.name ?? user.username}, void_reason = ${why.slice(0, 300)} WHERE id = ${id} AND voided_at IS NULL`);
  if (!n) throw new UserError('Voucher not found or already void.');
  await prisma.editLog.create({ data: { tableName: 'factory_cash_vouchers', recordId: id, fieldName: 'void', oldValue: 'active', newValue: why.slice(0, 300), ...auditUser(user) } });
  return `Cash voucher #${id} void.`;
}
