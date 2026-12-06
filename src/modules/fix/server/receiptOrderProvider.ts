import 'server-only';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { RCPT_RULE_LABEL } from '@/lib/finance/receiptMatch';
import { RCPT_LIST, linkReceipt, receiptRow, unlinkReceipt } from '@/modules/finance/server/receiptMap';
import { fixStates, saveFix } from './records';
import type { FixModel } from '@/lib/fix/core';
import type { FixInput, FixProvider } from './types';

// Fix screen of "Tally receipts -> orders" (Puja 06-12-2026): Accounts confirms the order of an unclear receipt (the
// rules' candidates first, any order from the dropdown), or marks it "No order" with a reason (refund, loan, other
// income …). An invoice / order ref on the receipt is never overridden. Undo / reject opens the receipt again.

const BACK = '/accounts/receipts-map';
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const rs = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

async function load(rowKey: string): Promise<FixModel | null> {
  const { d, r } = await receiptRow(rowKey);
  if (!r) return null;
  const o = r.orderId ? d.orders.get(r.orderId) : null;
  const label = (id: number) => {
    const x = d.orders.get(id);
    return x ? `PO ${x.po} · ${x.client}${x.poDate ? ` · ${dmy(x.poDate)}` : ''}${x.closed ? ' · closed' : ''}` : `Order #${id}`;
  };
  const cands = r.match?.candidates ?? [];
  const refLocked = cands.length > 0 && cands.every((c) => c.rule !== 'PARTY_AMOUNT');
  const ordered = [...d.orders.values()].filter((x) => !x.poDate || x.poDate <= r.date).sort((a, b) => (b.poDate ?? '').localeCompare(a.poDate ?? ''));
  return {
    listKey: RCPT_LIST,
    rowKey,
    title: 'Tally receipt – which order?',
    owner: 'Accounts',
    whatsWrong:
      r.state === 'PENDING'
        ? `This receipt is not linked to an order. ${r.match?.why ?? ''}`
        : r.state === 'NO_ORDER'
          ? `Marked "no order"${r.note ? `: ${r.note}` : ''}. Change it below if it is wrong.`
          : r.state === 'ON_ACCOUNT' || r.state === 'OTHER'
            ? `Marked ${r.state === 'ON_ACCOUNT' ? 'advance / on account' : 'not a customer receipt'} – ${r.note ?? ''}. Link it to an order below if you know it.`
            : `Linked${o ? ` to PO ${o.po} (${o.client})` : ''} – ${r.linkedBy ?? ''}. Change it below if it is wrong.`,
    facts: [
      { label: 'Receipt', value: `${r.voucherNo ?? r.id} · ${dmy(r.date)}` },
      { label: 'Party', value: r.party ?? '–' },
      { label: 'Amount', value: `${rs(r.amount)}${r.tds ? ` + TDS ${rs(r.tds)}` : ''}` },
      { label: 'Bill-wise ref / type', value: `${r.billRef ?? '–'}${r.mode ? ` (${r.mode})` : ''}` },
      { label: 'Order ref', value: r.orderRef ?? '–' },
      { label: 'Narration', value: r.narration ?? '–' },
    ],
    suggestions: cands.map((c) => ({
      choice: `o:${c.orderId}`,
      title: label(c.orderId),
      detail: `${RCPT_RULE_LABEL[c.rule]} – ${c.why} · score ${Math.round(c.score * 100)}`,
      ruleOk: true,
      ruleNote: null,
      score: c.score,
    })),
    creates: [],
    state: (await fixStates(RCPT_LIST)).get(rowKey),
    back: BACK,
    map: refLocked
      ? undefined
      : {
          label: 'Order of this receipt',
          options: ordered.slice(0, 400).map((x) => ({ value: String(x.id), label: label(x.id), hint: cands.some((c) => c.orderId === x.id) ? 'rule candidate' : undefined })),
          suggested: r.orderId ? String(r.orderId) : cands[0] ? String(cands[0].orderId) : null,
          suggestedBy: r.orderId || cands.length ? 'rule' : null,
          help: 'Orders with a PO dated on or before the receipt.',
        },
    notApplicable: refLocked ? undefined : { label: 'No order – refund, loan, other income', ruleOk: true, ruleNote: null, placeholder: 'What was it (refund, loan, interest, other income …)' },
  };
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const { d, r } = await receiptRow(rowKey);
  if (!r) throw new UserError('This receipt is no longer in the list.');
  const cands = r.match?.candidates ?? [];
  if (input.kind === 'na') {
    if (!input.reason) throw new UserError('Say what it was (refund, loan, other income …).');
    if (cands.length && cands.every((c) => c.rule !== 'PARTY_AMOUNT')) throw new UserError('The invoice / order ref on the receipt names an order – it is never overridden.');
    await unlinkReceipt(rowKey, user);
    await saveFix({ listKey: RCPT_LIST, rowKey, action: 'NOT_APPLICABLE', ruleOk: true, ruleNote: 'No order – not a sales receipt', reason: input.reason, targetLabel: 'No order', owner: 'Accounts' }, user);
    return 'Marked: no order.';
  }
  const raw = input.kind === 'suggestion' ? input.choice.replace(/^o:/, '') : input.kind === 'map' ? input.value : '';
  const orderId = Number(raw);
  const o = Number.isInteger(orderId) ? d.orders.get(orderId) : undefined;
  if (!o) throw new UserError('Choose the order.');
  await linkReceipt(rowKey, orderId, user);
  const ruleOk = cands.some((c) => c.orderId === orderId);
  await saveFix({ listKey: RCPT_LIST, rowKey, action: 'LINK', ruleOk, ruleNote: ruleOk ? null : 'Not a rule candidate (no invoice / order ref or amount fit) – Admin confirms', targetRef: String(orderId), targetLabel: `PO ${o.po}`, owner: 'Accounts' }, user);
  return `Linked to PO ${o.po}${ruleOk ? '' : ' – waits for Admin (outside the rules)'}.`;
}

export const receiptOrderProvider: FixProvider = {
  listKey: RCPT_LIST,
  title: 'Tally receipts → orders',
  caps: ['accounts.edit'],
  load,
  apply,
  onUndo: async (rowKey, user, targetRef, action) => {
    const { r } = await receiptRow(rowKey);
    if (!r) return;
    if (action === 'LINK' && (r.state === 'LINKED' || r.state === 'AUTO') && String(r.orderId) === targetRef) await unlinkReceipt(rowKey, user);
  },
};
