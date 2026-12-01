'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { can } from '@/lib/auth/permissions';
import { currentRole } from '@/lib/useCanEdit';
import type { Role } from '@/lib/auth/session';
import {
  addReworkCost,
  addReworkReceipt,
  attachBasis,
  basisFromArchive,
  createRework,
  deleteReworkCost,
  getReworkByOrder,
  reworksOfParent,
  searchBasisMails,
  searchParentOrders,
  updateRework,
  type BasisFile,
} from '@/modules/rework/server/service';

// Rework orders (Puja 30-11-2026): Orders → Add rework order; rework panel on the order page.

const MAX_FILE = 15 * 1024 * 1024;
const SHOP_FLOOR: Role[] = ['Admin', 'User', 'Production'];

async function fileOf(form: FormData): Promise<BasisFile | null> {
  const f = form.get('file');
  if (!(f instanceof File) || f.size === 0) return null;
  if (f.size > MAX_FILE) throw new UserError('The basis file is larger than 15 MB.');
  return { name: f.name, type: f.type, buffer: Buffer.from(await f.arrayBuffer()) };
}

export async function searchParentOrdersAction(q: unknown) {
  return read(() => searchParentOrders(String(q ?? '')));
}

export async function searchBasisMailsAction(q: unknown) {
  return read(() => searchBasisMails(String(q ?? '').slice(0, 200)));
}

/** form: parentOrderId, reason, items (JSON), operation, whereDone, whereNote, jobWorker, targetDate, status, statusNote, threadId?, file? */
export async function createReworkAction(form: FormData) {
  return write(async (user) => {
    const g = (k: string) => String(form.get(k) ?? '');
    let items: unknown = [];
    try {
      items = JSON.parse(g('items') || '[]');
    } catch {
      throw new UserError('Items could not be read.');
    }
    const file = await fileOf(form);
    const threadId = g('threadId').trim();
    const mail = !file && threadId ? await basisFromArchive(threadId) : null;
    return createRework(
      {
        parentOrderId: toId(form.get('parentOrderId'), 'parent order'),
        reason: g('reason'),
        items,
        operation: g('operation'),
        whereDone: g('whereDone'),
        whereNote: g('whereNote'),
        jobWorker: g('jobWorker'),
        targetDate: g('targetDate'),
        status: g('status'),
        statusNote: g('statusNote'),
      },
      user,
      { file, mail },
    );
  });
}

export async function getReworkAction(orderId: unknown) {
  return read(async () => {
    const r = await getReworkByOrder(toId(orderId, 'order'));
    // Production: no money (cost entries hidden).
    if (r && !can(await currentRole(), 'money.view')) return { ...r, costs: [], costTotal: 0 };
    return r;
  });
}

export async function reworksOfParentAction(orderId: unknown) {
  return read(async () => {
    const rows = await reworksOfParent(toId(orderId, 'order'));
    return can(await currentRole(), 'money.view') ? rows : rows.map((r) => ({ ...r, cost: 0 }));
  });
}

export async function updateReworkAction(reworkId: unknown, input: unknown) {
  // Satya (Production) updates where / status / target on the shop floor.
  return write((user) => updateRework(toId(reworkId, 'rework'), (input ?? {}) as Record<string, unknown>, user), { roles: SHOP_FLOOR });
}

export async function attachReworkBasisAction(reworkId: unknown, form: FormData) {
  return write(async (user) => {
    const file = await fileOf(form);
    const threadId = String(form.get('threadId') ?? '').trim();
    const mail = !file && threadId ? await basisFromArchive(threadId) : null;
    return attachBasis(toId(reworkId, 'rework'), { file, mail }, user);
  });
}

export async function addReworkReceiptAction(reworkId: unknown, input: unknown) {
  return write((user) => addReworkReceipt(toId(reworkId, 'rework'), (input ?? {}) as Record<string, unknown>, user), { roles: SHOP_FLOOR });
}

export async function addReworkCostAction(reworkId: unknown, input: unknown) {
  return write((user) => addReworkCost(toId(reworkId, 'rework'), (input ?? {}) as Record<string, unknown>, user));
}

export async function deleteReworkCostAction(costId: unknown) {
  return write((user) => deleteReworkCost(toId(costId, 'cost'), user));
}
