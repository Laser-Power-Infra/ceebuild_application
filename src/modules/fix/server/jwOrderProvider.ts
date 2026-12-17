import 'server-only';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { JW_RULE_LABEL } from '@/lib/accounts/jwOrderMatch';
import { JWO_LIST, jwoRow, linkJwBill, unlinkJwBill } from '@/modules/accounts/server/jwOrders';
import { fixStates, saveFix } from './records';
import type { FixModel } from '@/lib/fix/core';
import type { FixInput, FixProvider } from './types';

// Fix screen of "Job-work bills -> orders" (Puja 06-12-2026): Accounts confirms the order of an unclear galvanising /
// job-work bill (the rules' candidates first, any order from the dropdown), or marks it "No order – repairs, trials,
// own use" with a reason. A Tally order ref on the bill is never overridden. Undo / reject opens the bill again.

const BACK = '/accounts/jw-orders';
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const kgTxt = (n: number | null | undefined) => (n == null ? '–' : `${Math.round(n).toLocaleString('en-IN')} kg`);

async function load(rowKey: string): Promise<FixModel | null> {
  const { d, r } = await jwoRow(rowKey);
  if (!r) return null;
  const o = r.orderId ? d.orders.get(r.orderId) : null;
  const label = (id: number) => {
    const x = d.orders.get(id);
    return x ? `PO ${x.po} · ${x.client}${x.poDate ? ` · ${dmy(x.poDate)}` : ''}${x.closed ? ' · closed' : ''}` : `Order #${id}`;
  };
  const cands = r.match?.candidates ?? [];
  const ordered = [...d.orders.values()].filter((x) => !x.trading).filter((x) => !x.poDate || x.poDate <= r.date).sort((a, b) => (b.poDate ?? '').localeCompare(a.poDate ?? ''));
  const refLocked = r.match?.rule === 'REF' && cands.length > 0;
  return {
    listKey: JWO_LIST,
    rowKey,
    title: 'Job-work bill – which order?',
    owner: 'Accounts',
    whatsWrong:
      r.state === 'PENDING'
        ? `This ${r.galv ? 'galvanising' : 'job-work'} bill is not linked to an order. ${r.match?.why ?? ''}`
        : r.state === 'NO_ORDER'
          ? `Marked "no order"${r.noOrderReason ? `: ${r.noOrderReason}` : ''}. Change it below if it is wrong.`
          : `Linked${o ? ` to PO ${o.po} (${o.client})` : ''} – ${r.linkedBy ?? ''}. Change it below if it is wrong.`,
    facts: [
      { label: 'Bill', value: `${r.billNo} · ${dmy(r.date)}` },
      { label: 'Galvaniser / job worker', value: r.party },
      { label: 'Tally order ref', value: r.orderRef ?? '–' },
      { label: 'Challan nos. on the bill', value: r.refs.join(', ') || '–' },
      { label: 'Process', value: r.process || '–' },
      { label: 'Weight billed', value: kgTxt(r.kg) },
      { label: 'Amount', value: `₹${Math.round(r.amount).toLocaleString('en-IN')}` },
    ],
    suggestions: cands.map((c) => ({
      choice: `o:${c.orderId}`,
      title: label(c.orderId),
      detail: `${JW_RULE_LABEL[c.rule]} – ${c.why}${c.kg ? ` · ${kgTxt(c.kg)}` : ''} · score ${Math.round(c.score * 100)}`,
      ruleOk: true,
      ruleNote: null,
      score: c.score,
    })),
    creates: r.match?.refNotInApp
      ? [{ label: `Order ${r.match.refNotInApp} is not in the app`, href: '/accounts/sales-map', note: 'Create it from Tally on the sales map (never a duplicate); the bill then links by its ref.' }]
      : [],
    state: (await fixStates(JWO_LIST)).get(rowKey),
    back: BACK,
    map: refLocked
      ? undefined
      : {
          label: 'Order of this bill',
          options: ordered.slice(0, 400).map((x) => ({ value: String(x.id), label: label(x.id), hint: cands.some((c) => c.orderId === x.id) ? 'rule candidate' : undefined })),
          suggested: r.orderId ? String(r.orderId) : cands[0] ? String(cands[0].orderId) : null,
          suggestedBy: r.orderId || cands.length ? 'rule' : null,
          help: 'Orders running on the bill date first (PO dated after the bill are not offered).',
        },
    notApplicable: refLocked
      ? undefined
      : { label: 'No order – repairs, trials, own use', ruleOk: true, ruleNote: null, placeholder: 'What was it (repair job, trial lot, own use …)' },
  };
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const { d, r } = await jwoRow(rowKey);
  if (!r) throw new UserError('This bill is no longer in the list.');
  if (input.kind === 'na') {
    if (!input.reason) throw new UserError('Say what it was (repairs, trials, own use).');
    if (r.match?.rule === 'REF' && r.match.candidates.length) throw new UserError(`The Tally order ref "${r.orderRef}" names an order – it is never overridden.`);
    if (r.state === 'LINKED' || r.state === 'AUTO') await unlinkJwBill(rowKey, user, r);
    await saveFix({ listKey: JWO_LIST, rowKey, action: 'NOT_APPLICABLE', ruleOk: true, ruleNote: 'No order – repairs / trials / own use', reason: input.reason, targetLabel: 'No order', owner: 'Accounts' }, user);
    return 'Marked: no order.';
  }
  const raw = input.kind === 'suggestion' ? input.choice.replace(/^o:/, '') : input.kind === 'map' ? input.value : '';
  const orderId = Number(raw);
  const o = Number.isInteger(orderId) ? d.orders.get(orderId) : undefined;
  if (!o) throw new UserError('Choose the order.');
  await linkJwBill(rowKey, orderId, user);
  const ruleOk = !!r.match?.candidates.some((c) => c.orderId === orderId);
  await saveFix({ listKey: JWO_LIST, rowKey, action: 'LINK', ruleOk, ruleNote: ruleOk ? null : 'Not a rule candidate (no challan / sale / running-order fit) – Admin confirms', targetRef: String(orderId), targetLabel: `PO ${o.po}`, owner: 'Accounts' }, user);
  return `Linked to PO ${o.po}${ruleOk ? '' : ' – waits for Admin (outside the rules)'}.`;
}

export const jwOrderProvider: FixProvider = {
  listKey: JWO_LIST,
  title: 'Job-work bills → orders',
  caps: ['accounts.edit'],
  load,
  apply,
  onUndo: async (rowKey, user, targetRef, action) => {
    const { r } = await jwoRow(rowKey);
    if (!r) return;
    if (action === 'LINK' && (r.state === 'LINKED' || r.state === 'AUTO') && String(r.orderId) === targetRef) await unlinkJwBill(rowKey, user, r);
  },
};
