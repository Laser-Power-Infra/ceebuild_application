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
import { acceptSuggestion, deleteOpeningLine, freezeOpeningCost, requestAllCostCentres, saveCostCentre, saveOpeningAdjustment, tagVoucher } from '@/modules/accounts/server/mapping';
import { adjustAdvance, createIntimation, deleteMsmeVendor, holdBill, releaseHold, saveAdvance, saveBankSubmission, saveMsmeVendor, saveSplit, sendIntimation } from '@/modules/accounts/server/detail';
import { runJwLegacyMatch, saveBillMatchAction } from '@/modules/accounts/server/billMatch';
import { runJwOrderAutoLink } from '@/modules/accounts/server/jwOrders';
import { runUnbilledAutoLink } from '@/modules/dispatch/server/unbilled';
import { runDnOrderAutoLink } from '@/modules/dispatch/server/dnOrders';
import { runReceiptAutoLink } from '@/modules/finance/server/receiptMap';
import { uploadPartyStatement } from '@/modules/accounts/server/accountChecks';
import { markGap, unmarkGap } from '@/modules/accounts/server/gapRegister';
import { decidePartyMap, runPartyAutoLinkForm } from '@/modules/accounts/server/partyMap';
import { createOrderFromTally, fifoAction, linkBestAction, markNoOrderAction, runSalesOrderAutoLink, splitAction } from '@/modules/finance/server/salesOrderMap';
import { decideContractorBillMark, recheckContractorBillsAction, remapContractorBillsAction } from '@/modules/accounts/server/contractorBillMarks';
import { decideContractorBill, importStatement as importStatStatement, saveContractorBill, saveTdsSection } from '@/modules/accounts/server/statChecks';

// Accounts area (02-12-2026): every form posts here with a hidden `op` and `back` (the page to return to).
// Editors = accounts.edit (Admin, User, Accounts); approvals + settings = accounts.approve (Admin = Puja).

type Op = { cap: 'accounts.edit' | 'accounts.approve' | ('accounts.edit' | 'billing.edit')[]; run: (f: Form, u: AuthUser) => Promise<unknown> };
/** Sales map actions: Billing (Office) or Accounts. */
const SMAP_CAP: ('accounts.edit' | 'billing.edit')[] = ['billing.edit', 'accounts.edit'];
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
  // r3 (02-12-2026): order mapping, receivables / payables detail, bank submissions, bill match, statutory checks
  'map.freeze': { cap: 'accounts.edit', run: freezeOpeningCost },
  // Tally sales <-> order mapping (Puja 06-12-2026): rules + AI (AI links stay in Puja's review list)
  // Sales "Pending fix" row actions (Puja 06-12-2026): link best, mark no order, split by kg, FIFO (Laser, same state,
  // "Assumed"), create order from Tally (Office confirms, then all its invoices link).
  'smap.best': { cap: SMAP_CAP, run: (f, u) => linkBestAction(f.req('key', 'Voucher', 200), u) },
  'smap.noOrder': { cap: SMAP_CAP, run: (f, u) => markNoOrderAction(f.req('key', 'Voucher', 200), f.str('reason', 300), u) },
  'smap.fifo': { cap: SMAP_CAP, run: (f, u) => fifoAction(f.req('key', 'Voucher', 200), u) },
  'smap.split': {
    cap: SMAP_CAP,
    run: (f, u) =>
      splitAction(
        f.req('key', 'Voucher', 200),
        [1, 2, 3, 4].map((i) => ({ orderId: f.int(`o${i}`, 'Order') ?? 0, kg: f.num(`kg${i}`, 'kg') ?? 0 })),
        u,
      ),
  },
  'smap.create': {
    cap: SMAP_CAP,
    run: (f, u) => createOrderFromTally({ guid: f.req('key', 'Voucher', 200), poNumber: f.req('po', 'PO no.', 100), poDate: f.req('poDate', 'PO date', 10), docketId: f.id('docket', 'Docket'), state: f.req('state', 'State', 60) }, u),
  },
  'jwo.run': { cap: 'accounts.edit', run: async (_f, u) => { const r = await runJwOrderAutoLink(u); return `Auto-link run – ${r.linked} bill(s) linked by the rules, ${r.unclear} unclear (Fix), ${r.none} with no order found${r.refNotInApp ? `, ${r.refNotInApp} with a Tally ref not in the app` : ''}`; } },
  'dno.run': { cap: ['accounts.edit', 'billing.edit'], run: async (_f, u) => { const r = await runDnOrderAutoLink(u); return `Delivery notes run – ${r.linked} linked to their order by the rules, ${r.unclear} unclear (Fix), ${r.none} with no order found, ${r.kgDiff} with a kg difference against the app dispatch (shown)`; } },
  'unbilled.run': { cap: 'accounts.edit', run: async (_f, u) => { const r = await runUnbilledAutoLink(u); return `Unbilled dispatch check run – ${r.linked} lot(s) linked to a bill / return by the rules; ${r.open} still unbilled (${r.red} over the wait days).`; } },
  'rcpt.run': {
    cap: 'accounts.edit',
    run: async (_f, u) => {
      const r = await runReceiptAutoLink(u);
      if (r.skipped) return r.skipped;
      return `Auto-link run – ${r.linked} receipt(s) linked by the rules, ${r.onAccount} advance / on account, ${r.other} not customer receipts, ${r.unclear} unclear (Fix), ${r.none} with no order found`;
    },
  },
  'smap.run': { cap: 'accounts.edit', run: async (_f, u) => { const r = await runSalesOrderAutoLink(u); return `${r.linked} linked by the rules, ${r.ai} by AI (in Puja's review), ${r.noOrder} scrap = no order${r.restored ? `, ${r.restored} lost link(s) put back` : ''}${r.saved ? `, ${r.saved} PO / invoice match(es) saved` : ''}`; } },
  'map.adjust': { cap: 'accounts.approve', run: saveOpeningAdjustment },
  'map.deleteLine': { cap: 'accounts.approve', run: deleteOpeningLine },
  'map.costCentre': { cap: 'accounts.edit', run: saveCostCentre },
  'map.costCentreAll': { cap: 'accounts.edit', run: (_f, u) => requestAllCostCentres(u) },
  'map.tag': { cap: 'accounts.edit', run: tagVoucher },
  'map.accept': { cap: 'accounts.edit', run: acceptSuggestion },
  'rec.split': { cap: 'accounts.edit', run: saveSplit },
  'pay.msme': { cap: 'accounts.edit', run: saveMsmeVendor },
  'pay.msmeDelete': { cap: 'accounts.edit', run: deleteMsmeVendor },
  'pay.hold': { cap: 'accounts.edit', run: holdBill },
  'pay.release': { cap: 'accounts.edit', run: releaseHold },
  'pay.intimation': { cap: 'accounts.edit', run: createIntimation },
  'pay.intimationSend': { cap: 'accounts.edit', run: sendIntimation },
  'pay.advance': { cap: 'accounts.edit', run: saveAdvance },
  'pay.advanceAdjust': { cap: 'accounts.edit', run: adjustAdvance },
  'bank.submission': { cap: 'accounts.edit', run: saveBankSubmission },
  'bill.action': { cap: 'accounts.edit', run: saveBillMatchAction },
  // Job-work Bill Check from legacy records (Puja 06-12-2026): re-run of the legacy match over every bill
  'bill.legacyRun': { cap: 'accounts.edit', run: (_f, u) => runJwLegacyMatch(u) },
  'stat.import': { cap: 'accounts.edit', run: importStatStatement },
  'party.statement': { cap: 'accounts.edit', run: uploadPartyStatement },
  'gap.mark': { cap: 'accounts.edit', run: markGap },
  'gap.unmark': { cap: 'accounts.edit', run: unmarkGap },
  'partymap.run': { cap: 'accounts.edit', run: runPartyAutoLinkForm },
  'partymap.decide': { cap: 'accounts.edit', run: decidePartyMap },
  'stat.tdsSection': { cap: 'accounts.edit', run: saveTdsSection },
  'cbill.save': { cap: 'accounts.edit', run: saveContractorBill },
  'cbmark.decide': { cap: 'accounts.edit', run: decideContractorBillMark },
  'cbmark.recheck': { cap: 'accounts.edit', run: recheckContractorBillsAction },
  'cbmark.remap': { cap: 'accounts.edit', run: remapContractorBillsAction },
  'cbill.decide': { cap: 'accounts.approve', run: decideContractorBill }, // Puja approves; PF / ESI gate in decideContractorBill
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
        { roles: [...new Set((Array.isArray(op.cap) ? op.cap : [op.cap]).flatMap((c) => rolesWith(c)))] },
      )
    : { success: false as const, error: 'Unknown action.' };
  revalidatePath(back.split('?')[0]);
  const sep = back.includes('?') ? '&' : '?';
  const extra = r.success && typeof r.data === 'number' ? (f.str('op') === 'bank.automatch' ? `${r.data} line(s) matched` : f.str('op') === 'partymap.run' ? `Auto-link run – ${r.data} Tally name(s) checked` : f.str('op') === 'partymap.decide' ? (r.data ? `Saved – ${r.data} similar name(s) linked the same way` : 'Saved') : ['map.freeze', 'map.costCentreAll', 'stat.import', 'party.statement'].includes(f.str('op') ?? '') ? `Saved – ${r.data} row(s)` : 'Saved') : r.success && typeof r.data === 'string' && f.str('op') === 'smap.run' ? `Auto-link run – ${r.data}` : r.success && typeof r.data === 'string' ? r.data : 'Saved';
  redirect(`${back}${sep}${r.success ? `ok=${encodeURIComponent(extra)}` : `err=${encodeURIComponent(r.error)}`}`);
}

