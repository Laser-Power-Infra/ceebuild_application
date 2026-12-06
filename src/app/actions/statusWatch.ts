'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { UserError, write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { decideStatusWatch, scanStatusWatch, STATUS_WATCH_MIGRATION } from '@/modules/orders/server/statusWatch';

// PO lifecycle checks (Puja 06-12-2026): rejected / cancelled PO, draft copy, same PO again, same project.
// Decisions: Admin (orders.cancel). The check never changes an order by itself.
const str = (fd: FormData, k: string, max = 500) => {
  const v = String(fd.get(k) ?? '').trim();
  return v ? v.slice(0, max) : null;
};

export async function statusWatchFormAction(fd: FormData): Promise<void> {
  const back = (() => {
    const b = str(fd, 'back', 200);
    return b && b.startsWith('/') && !b.startsWith('//') ? b : '/orders';
  })();
  const r = await write<string>(
    async (u) => {
      if (str(fd, 'op', 10) === 'scan') {
        const s = await scanStatusWatch();
        if (!s) throw new UserError(`PO checks need migration ${STATUS_WATCH_MIGRATION} on the server.`);
        return `${s.raised} new PO check(s).`;
      }
      const id = Number(str(fd, 'id', 20));
      if (!Number.isInteger(id) || id <= 0) throw new UserError('Check missing.');
      return decideStatusWatch(id, str(fd, 'action', 20) ?? '', str(fd, 'remark'), u);
    },
    { roles: rolesWith('orders.cancel') },
  );
  revalidatePath('/orders');
  revalidatePath(back.split('?')[0]);
  redirect(`${back.split('?')[0]}?${r.success ? `pocheck=${encodeURIComponent(r.data)}` : `pocheckErr=${encodeURIComponent(r.error)}`}#po-checks`);
}
