'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { UserError, write } from '@/lib/actionResult';
import { isAdminRole } from '@/lib/auth/session';
import type { Role } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { canFix, providerOf } from '@/modules/fix/server/registry';
import { decideFix, reviewAiFix, undoFix } from '@/modules/fix/server/records';
import type { FixInput } from '@/modules/fix/server/types';

// The shared Fix screen posts here (Puja 06-12-2026). The provider re-builds the screen on the server and decides
// whether the chosen fix follows the rules (never trusted from the form).

const ALL: Role[] = ['Admin', 'Management', 'User', 'Accounts', 'Purchase', 'Production', 'Execution', 'QC'] as Role[];
const str = (fd: FormData, k: string, max = 500) => {
  const v = String(fd.get(k) ?? '').trim();
  return v ? v.slice(0, max) : null;
};
const safeBack = (b: string | null) => (b && b.startsWith('/') && !b.startsWith('//') ? b : '/accounts/tally');

/** The fix was undone / rejected: the list's provider reverses its effect (e.g. removes a link). */
async function reverseEffect(id: number, u: AuthUser) {
  const r = await prisma.fixRecord.findUnique({ where: { id } }).catch(() => null);
  const p = r ? providerOf(r.listKey) : null;
  if (r && p?.onUndo) await p.onUndo(r.rowKey, u, r.targetRef, r.action);
}

export async function fixFormAction(fd: FormData): Promise<void> {
  const op = str(fd, 'op', 20) ?? '';
  const list = str(fd, 'list', 40) ?? '';
  const k = str(fd, 'k', 300) ?? '';
  const back = safeBack(str(fd, 'back', 300));
  const p = providerOf(list);
  const r = await write<string>(
    async (u) => {
      if (!p) throw new UserError('Unknown list.');
      if (op === 'review') {
        if (!isAdminRole(u.role)) throw new UserError('Only Admin (Puja) reviews AI fixes.');
        const id = Number(str(fd, 'id', 20));
        if (!Number.isInteger(id) || id <= 0) throw new UserError('Fix missing.');
        const ok = str(fd, 'ok', 5) === '1';
        await reviewAiFix(id, ok, str(fd, 'remark'), u);
        if (!ok) await reverseEffect(id, u);
        return ok ? 'Reviewed – AI fix OK.' : 'Reviewed – AI fix undone, the row is open again.';
      }
      if (op === 'decide' || op === 'undo') {
        const id = Number(str(fd, 'id', 20));
        if (!Number.isInteger(id) || id <= 0) throw new UserError('Fix missing.');
        if (op === 'decide') {
          if (!isAdminRole(u.role)) throw new UserError('Only Admin decides fixes that break a rule.');
          const approve = str(fd, 'approve', 5) === '1';
          await decideFix(id, approve, str(fd, 'remark'), u);
          if (!approve) await reverseEffect(id, u);
          return approve ? 'Approved – the row is closed.' : 'Rejected – the row is open again.';
        }
        await undoFix(id, u, isAdminRole(u.role));
        await reverseEffect(id, u);
        return 'Undone – the row is open again.';
      }
      if (!canFix(u.role, p)) throw new UserError('Your login cannot fix rows of this list.');
      const input: FixInput | null =
        op === 'apply' ? { kind: 'suggestion', choice: str(fd, 'choice', 400) ?? '' } : op === 'na' ? { kind: 'na', reason: str(fd, 'reason') } : op === 'map' ? { kind: 'map', value: str(fd, 'value', 100) ?? '' } : op === 'note' ? { kind: 'note', reason: str(fd, 'reason') } : null;
      if (!input) throw new UserError('Unknown action.');
      return p.apply(k, input, u);
    },
    { roles: ALL },
  );
  revalidatePath(back.split('?')[0]);
  revalidatePath('/fix');
  const q = `list=${encodeURIComponent(list)}&k=${encodeURIComponent(k)}&back=${encodeURIComponent(back)}`;
  redirect(`/fix?${q}&${r.success ? `ok=${encodeURIComponent(r.data)}` : `err=${encodeURIComponent(r.error)}`}`);
}
