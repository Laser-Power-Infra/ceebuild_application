'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { UserError, write } from '@/lib/actionResult';
import { priorityOneForCall, setMarkPriority } from '@/modules/production/server/markPriority';

// Mark priority (backlog 3.9, Puja 09-12-2026): Admin sets a mark's priority (all stages or one stage) on the order page,
// or Priority 1 for every mark of an inspection call / offer. Logged in edit_logs.
const str = (fd: FormData, k: string, max = 300) => {
  const v = String(fd.get(k) ?? '').trim();
  return v ? v.slice(0, max) : null;
};

export async function markPriorityFormAction(fd: FormData): Promise<void> {
  const orderId = Number(str(fd, 'orderId', 20));
  const back = Number.isInteger(orderId) && orderId > 0 ? `/orders/${orderId}` : '/orders';
  const r = await write<string>(
    async (u) => {
      if (!Number.isInteger(orderId) || orderId <= 0) throw new UserError('Order missing.');
      if (str(fd, 'op', 10) === 'call') {
        const callId = Number(str(fd, 'callId', 20));
        if (!Number.isInteger(callId) || callId <= 0) throw new UserError('Pick an inspection call / offer.');
        return priorityOneForCall(orderId, callId, str(fd, 'reason'), u);
      }
      return setMarkPriority(orderId, { markNo: str(fd, 'markNo', 100), stage: str(fd, 'stage', 20), priority: str(fd, 'priority', 5), reason: str(fd, 'reason') }, u);
    },
    { roles: ['Admin'], fallback: 'Could not set the mark priority' },
  );
  revalidatePath(back);
  redirect(`${back}?${r.success ? `mpok=${encodeURIComponent(r.data)}` : `mperr=${encodeURIComponent(r.error)}`}#mark-priority`);
}
