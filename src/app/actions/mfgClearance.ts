'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { read, write, UserError } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { addOrderMc, decideOrderMc, orderMcRecord } from '@/modules/orders/server/mfgClearance';

// Manufacturing clearance register (Puja 10-12-2026): the planning screens read the orders' MCs in one batch; the order
// page adds an MC (orders.edit) and confirms / dismisses an MC to confirm (Admin – "MC to confirm for Puja").

/** Order id -> MC no(s). + date(s) / "MC pending", for the order ids a planning screen shows (one call per screen). */
export async function orderMcAction(orderIds: unknown) {
  return read(async () => {
    const ids = (Array.isArray(orderIds) ? orderIds : []).map(Number).filter((x) => Number.isInteger(x) && x > 0);
    return orderMcRecord(ids);
  });
}

const str = (fd: FormData, k: string, max = 500) => {
  const v = String(fd.get(k) ?? '').trim();
  return v ? v.slice(0, max) : null;
};

export async function mcRegisterFormAction(fd: FormData): Promise<void> {
  const orderId = Number(str(fd, 'orderId', 20));
  const back = Number.isInteger(orderId) && orderId > 0 ? `/orders/${orderId}` : '/orders';
  const op = str(fd, 'op', 20) ?? 'add';
  const input = { mcNo: str(fd, 'mcNo', 100), mcDate: str(fd, 'mcDate', 30), lot: str(fd, 'lot', 120), qty: str(fd, 'qty', 30), qtyUnit: str(fd, 'qtyUnit', 20), link: str(fd, 'link'), note: str(fd, 'note') };
  const r =
    op === 'add'
      ? await write<string>(
          async (u) => {
            if (!(orderId > 0)) throw new UserError('Order missing.');
            return addOrderMc(orderId, input, u);
          },
          { roles: rolesWith('orders.edit') },
        )
      : await write<string>(
          async (u) => {
            if (!(orderId > 0)) throw new UserError('Order missing.');
            return decideOrderMc(orderId, { ...input, op, id: str(fd, 'id', 20), sourceKey: str(fd, 'sourceKey', 200), reason: str(fd, 'reason', 300) }, u);
          },
          { roles: rolesWith('orders.cancel') },
        );
  revalidatePath(back);
  redirect(`${back}?${r.success ? `mcok=${encodeURIComponent(r.data)}` : `mcerr=${encodeURIComponent(r.error)}`}#mfg-clearance`);
}
