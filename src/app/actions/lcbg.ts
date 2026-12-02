'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { write } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { Form } from '@/modules/accounts/server/common';
import {
  checkBill,
  createBill,
  deleteContact,
  moveAmendment,
  moveBg,
  moveBill,
  recordAck,
  requestAmendment,
  saveBgRequest,
  saveContact,
  saveLc,
  sendBill,
  submitBg,
  submitBill,
  syncApprovals,
  tickBillDoc,
  uploadBillDoc,
  uploadLc,
} from '@/modules/accounts/server/lcbg';
import { blocking, type Discrepancy } from '@/lib/accounts/lcbg';

// ACC-02 LC / BG (/accounts/lc-bg): every form posts here with a hidden `op` and `back`.
// Accounts prepares (accounts.edit); Puja decides in the approval queue (controls module), not here.

type Op = { cap: 'accounts.edit' | 'accounts.approve'; run: (f: Form, u: AuthUser) => Promise<unknown>; msg?: (r: unknown) => string };
const OPS: Record<string, Op> = {
  'contact.save': { cap: 'accounts.edit', run: saveContact },
  'contact.delete': { cap: 'accounts.edit', run: deleteContact },
  'lc.save': { cap: 'accounts.edit', run: saveLc },
  'lc.upload': { cap: 'accounts.edit', run: uploadLc, msg: () => 'LC copy stored – check the values read and confirm' },
  'amd.request': { cap: 'accounts.edit', run: requestAmendment, msg: () => 'Request logged – print the letter from the row' },
  'amd.move': { cap: 'accounts.edit', run: moveAmendment },
  'bill.create': { cap: 'accounts.edit', run: createBill, msg: () => 'Bill pack compiled' },
  'bill.upload': { cap: 'accounts.edit', run: uploadBillDoc },
  'bill.tick': { cap: 'accounts.edit', run: tickBillDoc },
  'bill.check': {
    cap: 'accounts.edit',
    run: checkBill,
    msg: (r) => {
      const ds = (r as Discrepancy[]) ?? [];
      return ds.length ? `Check done: ${blocking(ds).length} to fix, ${ds.length - blocking(ds).length} warning(s)` : 'Check done: no discrepancies';
    },
  },
  'bill.submit': { cap: 'accounts.edit', run: submitBill, msg: () => 'Sent to Puja in the approval queue' },
  'bill.send': { cap: 'accounts.edit', run: sendBill, msg: () => 'Logged – mail draft ready (auto-send is off)' },
  'bill.move': { cap: 'accounts.edit', run: moveBill },
  'bg.save': { cap: 'accounts.edit', run: saveBgRequest },
  'bg.submit': { cap: 'accounts.edit', run: submitBg, msg: () => 'Sent to Puja in the approval queue' },
  'bg.move': { cap: 'accounts.edit', run: moveBg },
  'sub.ack': { cap: 'accounts.edit', run: recordAck },
  sync: { cap: 'accounts.edit', run: (_f, u) => syncApprovals(u), msg: (r) => `${r} decision(s) read from the approval queue` },
};

const safeBack = (b: string | null) => (b && /^\/accounts\/lc-bg(\?[\w=&%.-]*)?(#[\w-]*)?$/.test(b) ? b : '/accounts/lc-bg');

export async function lcbgFormAction(fd: FormData): Promise<void> {
  const f = new Form(fd);
  const back = safeBack(f.str('back', 200));
  const key = f.str('op', 40) ?? '';
  const op = OPS[key];
  const r = op ? await write((u) => op.run(f, u), { roles: rolesWith(op.cap) }) : { success: false as const, error: 'Unknown action.' };
  revalidatePath('/accounts/lc-bg');
  const [path, hash] = back.split('#');
  const sep = path.includes('?') ? '&' : '?';
  const ok = r.success ? (op?.msg ? op.msg(r.data) : 'Saved') : '';
  redirect(`${path}${sep}${r.success ? `ok=${encodeURIComponent(ok)}` : `err=${encodeURIComponent(r.error)}`}${hash ? `#${hash}` : ''}`);
}
