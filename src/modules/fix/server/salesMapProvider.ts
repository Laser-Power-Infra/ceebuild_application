import 'server-only';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { AUTO_RULES, SM_RULE_LABEL, isScrapSale, poNotAfter, sameState } from '@/lib/finance/salesOrderMatch';
import { sameParty } from '@/lib/stores/tallyIncoming';
import { SMAP_LIST, SM_STATE_LABEL, aiPick, linkVoucher, markNoOrder, orderBalances, salesMapRow, smapRowKey, unlinkVoucher } from '@/modules/finance/server/salesOrderMap';
import { fixStates, saveFix } from './records';
import type { FixModel } from '@/lib/fix/core';
import type { FixInput, FixProvider } from './types';

// Fix screen of the Tally sales <-> order list (Puja 06-12-2026): Billing confirms the order of an unclear Tally sales
// voucher (rules' / AI's candidates first, any order from the dropdown), or marks it "No order – scrap / misc sale".
// A pick that follows the rules (a rule's candidate of the same party, or an order of the same party; scrap item for
// "no order") applies at once; anything else is applied too and waits for Admin. Undo / reject opens the voucher again.

const BACK = '/accounts/sales-map';
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const guidOf = (rowKey: string) => (rowKey.startsWith('sm:') ? rowKey.slice(3) : '');
const kgTxt = (n: number | null) => (n == null ? '–' : `${Math.round(n).toLocaleString('en-IN')} kg`);

async function load(rowKey: string): Promise<FixModel | null> {
  const { d, r } = await salesMapRow(guidOf(rowKey));
  if (!r) return null;
  const o = r.orderId ? d.orderById.get(r.orderId) : null;
  // Puja 06-12-2026: a PO dated after the invoice is never offered; Laser state units are different parties – same
  // party = same name AND same state (when both are known); other-state orders only further down, marked.
  const fits = (x: (typeof d.orders)[number]) => poNotAfter(x.poDate, r.date);
  const vState = r.partyState ?? null;
  const stateFits = (x: (typeof d.orders)[number]) => !vState || !x.state || sameState(vState, x.state);
  const partyOrders = d.orders.filter((x) => fits(x) && stateFits(x) && !!r.party && x.parties.some((p) => sameParty(p, r.party)));
  const others = d.orders.filter((x) => x.open && fits(x) && !partyOrders.includes(x));
  const label = (x: (typeof d.orders)[number]) => `PO ${x.po} · ${x.client}${x.project ? ` · ${x.project}` : ''}${x.open ? '' : ' · closed'}`;
  const scrap = isScrapSale({ items: r.items, voucherType: r.voucherType });
  // Best first: the AI's pick of unclear vouchers on top (one lite call, cached), then the rules' order. Every
  // candidate is listed (Puja 06-12-2026: never "10 candidates" with only one visible).
  const bal = await orderBalances();
  const ai = r.state === 'PENDING' && r.match.candidates.length >= 2 && !r.match.createRef ? await aiPick(r, d.orderById) : null;
  const cands = ai ? [...r.match.candidates.filter((c) => c.orderId === ai.orderId), ...r.match.candidates.filter((c) => c.orderId !== ai.orderId)] : r.match.candidates;
  return {
    listKey: SMAP_LIST,
    rowKey,
    title: 'Tally sale – which app order?',
    owner: 'Billing',
    whatsWrong:
      r.state === 'PENDING'
        ? `This Tally sale is not mapped to an app order. ${r.match.why}.`
        : `${SM_STATE_LABEL[r.state]}${o ? `: PO ${o.po} (${o.client})` : ''} – ${r.how}. Change it below if it is wrong.`,
    facts: [
      { label: 'Tally voucher', value: `${r.voucherNo ?? '?'} · ${dmy(r.date)}${r.voucherType ? ` · ${r.voucherType}` : ''}` },
      { label: 'Party', value: r.party ?? 'not given' },
      { label: 'Tally order ref', value: r.orderRef ?? '–' },
      { label: 'Dispatch ref', value: r.dispatchRef ?? '–' },
      { label: 'Items', value: r.items.join(', ') || '–' },
      { label: 'Quantity', value: kgTxt(r.kg) },
      { label: 'Taxable value', value: `₹${Math.round(r.amount).toLocaleString('en-IN')}` },
    ],
    suggestions: cands.map((c, n) => {
      const x = d.orderById.get(c.orderId);
      const sameP = !!x && !!r.party && x.parties.some((p) => sameParty(p, r.party));
      // Same-party, same-state orders (fix list 7) follow the rules once Billing picks one.
      const ok = (AUTO_RULES.includes(c.rule) || c.rule === 'PARTY_ITEM') && sameP;
      return {
        choice: `o:${c.orderId}`,
        title: x ? `${label(x)}${bal.get(c.orderId) ? ` · balance ${kgTxt(bal.get(c.orderId)!)}` : ''}` : `Order #${c.orderId}`,
        detail: `${ai && n === 0 ? `AI: ${ai.why} · ` : ''}${SM_RULE_LABEL[c.rule]} – ${c.why}${x?.items.length ? ` · items: ${x.items.slice(0, 3).join(', ')}` : ''} · score ${Math.round(c.score * 100)}`,
        ruleOk: ok || sameP,
        ruleNote: ok || sameP ? null : 'The party of the order differs from the Tally party – Admin confirms',
        score: c.score,
      };
    }),
    creates: [
      { label: r.match.ownSo ? `Create order from Tally – type the client PO no. (${r.orderRef} is our own SO no.)` : `Create order${r.match.createRef ? ` ${r.match.createRef}` : r.orderRef ? ` ${r.orderRef}` : ''} from Tally`, href: `/accounts/sales-map/create?k=${encodeURIComponent(r.key)}`, note: 'Party, PO no., items and qty from the Tally invoices; Office confirms, then every invoice of it links.' },
      { label: 'Order not in the app yet (PO copy)', href: '/po-intake', note: 'Book the PO from its copy; the voucher then maps by its order ref.' },
    ],
    state: (await fixStates(SMAP_LIST)).get(rowKey),
    back: BACK,
    map: {
      label: 'App order of this Tally sale',
      options: [...partyOrders, ...others].slice(0, 300).map((x) => ({ value: String(x.id), label: label(x), hint: partyOrders.includes(x) ? 'same party, same state' : vState && x.state && !sameState(vState, x.state) ? `other state (${x.state})` : undefined })),
      suggested: r.orderId ? String(r.orderId) : r.match.candidates[0] ? String(r.match.candidates[0].orderId) : null,
      suggestedBy: r.orderId || r.match.candidates.length ? 'rule' : null,
      help: 'Orders of the same party first. The Tally order ref is saved on the order, so the next invoices with that ref map by themselves.',
    },
    notApplicable: {
      label: 'No order – scrap / misc sale',
      ruleOk: scrap,
      ruleNote: scrap ? null : 'Not a scrap item – Admin confirms the misc sale',
      placeholder: 'What was sold (e.g. old machine, consumables, misc)',
    },
  };
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const { d, r } = await salesMapRow(guidOf(rowKey));
  if (!r) throw new UserError('This Tally sale is no longer in the list.');
  if (input.kind === 'na') {
    const scrap = isScrapSale({ items: r.items, voucherType: r.voucherType });
    if (!scrap && !input.reason) throw new UserError('Say what was sold (misc sale).');
    if (r.state === 'MAPPED' || r.state === 'AUTO') await unlinkVoucher(r.key, user);
    await markNoOrder(r, scrap ? 'SCRAP' : 'MISC', input.reason, user);
    await saveFix({ listKey: SMAP_LIST, rowKey, action: 'NOT_APPLICABLE', ruleOk: scrap, ruleNote: scrap ? 'Scrap sale – no order' : 'Misc sale – no order (not a scrap item)', reason: input.reason, targetLabel: scrap ? 'No order – scrap' : 'No order – misc', owner: 'Billing' }, user);
    return scrap ? 'Marked: no order – scrap sale.' : 'Marked: no order – misc sale (Admin confirms).';
  }
  const raw = input.kind === 'suggestion' ? input.choice.replace(/^o:/, '') : input.kind === 'map' ? input.value : '';
  const orderId = Number(raw);
  const o = Number.isInteger(orderId) ? d.orderById.get(orderId) : undefined;
  if (!o) throw new UserError('Choose the app order.');
  const sameP = !!r.party && o.parties.some((p) => sameParty(p, r.party));
  // Picking the AI's own suggestion is applied but stays in Puja's AI review list.
  const aiTop = input.kind === 'suggestion' && r.match.candidates.length >= 2 && !r.match.createRef ? await aiPick(r, d.orderById) : null;
  await linkVoucher(r, orderId, user.name, user, true, d);
  await saveFix(
    { listKey: SMAP_LIST, rowKey, action: 'LINK', ruleOk: sameP, ruleNote: sameP ? null : 'The party of the order differs from the Tally party – Admin confirms', targetRef: String(orderId), targetLabel: `PO ${o.po}`, owner: 'Billing', ai: aiTop?.orderId === orderId },
    user,
  );
  return `Linked to PO ${o.po}${sameP ? '' : ' – waits for Admin (party differs)'}. The Tally order ref is saved on the order.`;
}

export const smapProvider: FixProvider = {
  listKey: SMAP_LIST,
  title: 'Tally sales ↔ app orders',
  caps: ['billing.edit', 'accounts.edit'],
  load,
  apply,
  // Only the effect of the undone fix is reversed: a later link to another order stays.
  onUndo: async (rowKey, user, targetRef, action) => {
    const { r } = await salesMapRow(guidOf(rowKey));
    if (!r) return;
    const isLink = action === 'LINK' && (r.state === 'MAPPED' || r.state === 'AUTO') && String(r.orderId) === targetRef;
    const isNoOrder = action === 'NOT_APPLICABLE' && r.state === 'NO_ORDER';
    if (isLink || isNoOrder) await unlinkVoucher(r.key, user);
  },
};
export { smapRowKey };
