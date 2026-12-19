'use server';

import { prisma } from '@/lib/prisma';
import { read, write, UserError } from '@/lib/actionResult';

export type OfficeExpenseRow = { id: number; itemName: string; amount: number; createdAt: string; createdByName: string | null };

/** Office expenses, newest first. */
export async function listOfficeExpenses(limit = 500): Promise<OfficeExpenseRow[]> {
  const rows = await prisma.officeExpense.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: Math.min(Math.max(1, limit), 2000) });
  return rows.map((r) => ({ id: r.id, itemName: r.itemName, amount: Number(r.amount), createdAt: r.createdAt.toISOString(), createdByName: r.createdByName }));
}

export async function listOfficeExpensesAction() {
  return read(() => listOfficeExpenses());
}

/** Add one expense (item name + amount ₹ > 0). Any signed-in editor. */
export async function addOfficeExpenseAction(input: { itemName: unknown; amount: unknown }) {
  return write(async (user) => {
    const itemName = String(input?.itemName ?? '').trim();
    const amount = Number(input?.amount);
    if (!itemName) throw new UserError('Item name is required.');
    if (itemName.length > 500) throw new UserError('Item name is too long (max 500 characters).');
    if (!Number.isFinite(amount) || amount <= 0) throw new UserError('Amount must be a number greater than 0.');
    if (amount >= 1e12) throw new UserError('Amount is too large.');
    const row = await prisma.officeExpense.create({
      data: { itemName, amount: Math.round(amount * 100) / 100, createdById: user.id, createdByName: user.name },
    });
    return { id: row.id };
  });
}
