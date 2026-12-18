'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { UserError, write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { applyFreshPo, applyFreshPoOnAwaitedOrder, cancelAwaitedRevision } from '@/modules/orders/server/awaitedRevision';

// Revision awaited – fresh PO / MC (Puja 08-12-2026): Admin applies the client's fresh PO to the existing order, or cancels.
const str = (fd: FormData, k: string, max = 500) => {
  const v = String(fd.get(k) ?? '').trim();
  return v ? v.slice(0, max) : null;
};
const num = (fd: FormData, k: string) => {
  const v = str(fd, k, 30);
  if (!v) return null;
  const n = Number(v.replace(/,/g, ''));
  if (!Number.isFinite(n)) throw new UserError(`${k}: enter a number.`);
  return n;
};

export async function awaitedRevisionFormAction(fd: FormData): Promise<void> {
  const orderId = Number(str(fd, 'orderId', 20));
  const back = Number.isInteger(orderId) && orderId > 0 ? `/orders/${orderId}` : '/orders';
  const r = await write<string>(
    async (u) => {
      if (str(fd, 'op', 10) === 'direct') {
        // PO-awaited order with no awaited revision (Puja 18-12-2026): the fresh PO with its line, applied at once.
        if (!Number.isInteger(orderId) || orderId <= 0) throw new UserError('Order missing.');
        return applyFreshPoOnAwaitedOrder(
          orderId,
          { poNos: str(fd, 'poNos', 500) ?? '', poDate: str(fd, 'poDate', 10) ?? '', mcNo: str(fd, 'mcNo', 100), description: str(fd, 'description', 1000) ?? '', unit: str(fd, 'unit', 20) ?? '', qty: num(fd, 'qty'), rate: num(fd, 'rate') },
          u,
        );
      }
      const id = Number(str(fd, 'id', 20));
      if (!Number.isInteger(id) || id <= 0) throw new UserError('Revision missing.');
      if (str(fd, 'op', 10) === 'cancel') return cancelAwaitedRevision(id, str(fd, 'reason'), u);
      return applyFreshPo(id, { poNo: str(fd, 'poNo', 100) ?? '', poDate: str(fd, 'poDate', 10) ?? '', mcNo: str(fd, 'mcNo', 100), rate: num(fd, 'rate'), qty: num(fd, 'qty') }, u);
    },
    { roles: rolesWith('orders.cancel') },
  );
  revalidatePath(back);
  redirect(`${back}?${r.success ? `revok=${encodeURIComponent(r.data)}` : `reverr=${encodeURIComponent(r.error)}`}#awaited-revision`);
}
