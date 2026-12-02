'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { write } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { Form, saveSetting } from '@/modules/accounts/server/common';
import { autoMatch, explainLine, importStatement, saveBalance, saveBankAccount, saveCharge, saveInstrument, softDelete, trackSecurity } from '@/modules/accounts/server/banking';
import { addPlanLine, markPaid, planDecision, removePlanLine } from '@/modules/accounts/server/payments';
import { deleteCashItem, saveCashItem, takeSnapshot } from '@/modules/accounts/server/cashflow';
import { approveBudget, copyBudget, saveBudgetLine } from '@/modules/accounts/server/budget';
import { deleteStatutory, saveClaim, saveComplianceItem, saveFiling, saveLicence, savePolicy, saveValueCheck } from '@/modules/accounts/server/statutory';
import { savePriceCheck, saveCompany, saveGroupRecon } from '@/modules/accounts/server/group';

// Accounts area (02-12-2026): every form posts here with a hidden `op` and `back` (the page to return to).
// Editors = accounts.edit (Admin, User, Accounts); approvals + settings = accounts.approve (Admin = Puja).

type Op = { cap: 'accounts.edit' | 'accounts.approve'; run: (f: Form, u: AuthUser) => Promise<unknown> };
const OPS: Record<string, Op> = {
  'bank.account': { cap: 'accounts.edit', run: saveBankAccount },
  'bank.balance': { cap: 'accounts.edit', run: saveBalance },
  'bank.instrument': { cap: 'accounts.edit', run: saveInstrument },
  'bank.track': { cap: 'accounts.edit', run: trackSecurity },
  'bank.charge': { cap: 'accounts.edit', run: saveCharge },
  'bank.statement': { cap: 'accounts.edit', run: importStatement },
  'bank.automatch': { cap: 'accounts.edit', run: (_f, u) => autoMatch(u) },
  'bank.explain': { cap: 'accounts.edit', run: explainLine },
  'bank.delete': { cap: 'accounts.edit', run: (f, u) => softDelete(f.oneOf('table', ['acc_bank_instruments', 'acc_bank_charges', 'acc_bank_accounts', 'acc_bank_statement_lines'] as const), f.id('id'), u) },
  'plan.add': { cap: 'accounts.edit', run: addPlanLine },
  'plan.remove': { cap: 'accounts.edit', run: removePlanLine },
  'plan.submit': { cap: 'accounts.edit', run: planDecision }, // SUBMIT / REOPEN (planCan checks the rest)
  'plan.decide': { cap: 'accounts.approve', run: planDecision }, // APPROVE / REJECT – Puja, never the preparer
  'plan.paid': { cap: 'accounts.edit', run: markPaid },
  'cash.item': { cap: 'accounts.edit', run: saveCashItem },
  'cash.itemDelete': { cap: 'accounts.edit', run: deleteCashItem },
  'cash.snapshot': { cap: 'accounts.edit', run: takeSnapshot },
  'budget.line': { cap: 'accounts.edit', run: saveBudgetLine },
  'budget.copy': { cap: 'accounts.edit', run: copyBudget },
  'budget.approve': { cap: 'accounts.approve', run: approveBudget },
  'stat.licence': { cap: 'accounts.edit', run: saveLicence },
  'stat.policy': { cap: 'accounts.edit', run: savePolicy },
  'stat.value': { cap: 'accounts.edit', run: saveValueCheck },
  'stat.claim': { cap: 'accounts.edit', run: saveClaim },
  'stat.filing': { cap: 'accounts.edit', run: saveFiling },
  'stat.item': { cap: 'accounts.edit', run: saveComplianceItem },
  'stat.delete': { cap: 'accounts.edit', run: deleteStatutory },
  'group.company': { cap: 'accounts.approve', run: saveCompany }, // pricing basis = management decision
  'group.recon': { cap: 'accounts.edit', run: saveGroupRecon },
  'group.price': { cap: 'accounts.edit', run: savePriceCheck },
  'settings.save': {
    cap: 'accounts.approve',
    run: async (f, u) => {
      const key = f.req('key', 'Setting', 60);
      const raw = f.str('value', 500);
      const asNum = raw === null ? null : Number(raw.replace(/,/g, ''));
      const isNum = raw !== null && Number.isFinite(asNum);
      await saveSetting(key, isNum ? asNum : null, isNum ? null : raw, u);
    },
  },
};

const safeBack = (b: string | null) => (b && /^\/accounts(\/[a-z-]*)?(\?[\w=&%.-]*)?$/.test(b) ? b : '/accounts');

export async function accountsFormAction(fd: FormData): Promise<void> {
  const f = new Form(fd);
  const back = safeBack(f.str('back', 200));
  const op = OPS[f.str('op', 40) ?? ''];
  const r = op
    ? await write(
        (u) => op.run(f, u),
        { roles: rolesWith(op.cap) },
      )
    : { success: false as const, error: 'Unknown action.' };
  revalidatePath(back.split('?')[0]);
  const sep = back.includes('?') ? '&' : '?';
  const extra = r.success && typeof r.data === 'number' && f.str('op') === 'bank.automatch' ? `${r.data} line(s) matched` : 'Saved';
  redirect(`${back}${sep}${r.success ? `ok=${encodeURIComponent(extra)}` : `err=${encodeURIComponent(r.error)}`}`);
}

