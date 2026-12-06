import 'server-only';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { DN_RULE_LABEL } from '@/lib/dispatch/dnOrderMatch';
import { sameParty } from '@/lib/stores/tallyIncoming';
import { DNO_HREF, DNO_LIST, dnoRow, linkDn, unlinkDn } from '@/modules/dispatch/server/dnOrders';
import { fixStates, saveFix } from './records';
import type { FixModel } from '@/lib/fix/core';
import type { FixInput, FixProvider } from './types';

// Fix screen of "Tally delivery notes -> orders" (Puja 06-12-2026, fix list 9): Accounts / Dispatch confirm the order
// of an unclear Tally delivery note (the rules' candidates first, orders of the same party from the dropdown), or mark
// it "No order" (sample, replacement, own use …) with a reason. A Tally order ref is never overridden. A kg difference
// against the app dispatch is shown. Undo / reject opens the note again.

const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const kgTxt = (n: number | null | undefined) => (n == null ? '–' : `${Math.round(n).toLocaleString('en-IN')} kg`);

async function load(rowKey: string): Promise<FixModel | null> {
  const { d, r } = await dnoRow(rowKey);
  if (!r) return null;
  const o = r.orderId ? d.orders.get(r.orderId) : null;
  const label = (id: number) => {
    const x = d.orders.get(id);
    return x ? `PO ${x.po} · ${x.client}${x.state ? ` · ${x.state}` : ''}${x.poDate ? ` · ${dmy(x.poDate)}` : ''}${x.closed ? ' · closed' : ''}` : `Order #${id}`;
  };
  const cands = r.match?.candidates ?? [];
  const refLocked = r.match?.rule === 'REF' && cands.length > 0;
  const party = [...d.orders.values()].filter((x) => (!x.poDate || x.poDate <= r.date) && !!r.party && sameParty(x.client, r.party)).sort((a, b) => (b.poDate ?? '').localeCompare(a.poDate ?? ''));
  const rest = [...d.orders.values()].filter((x) => !x.closed && (!x.poDate || x.poDate <= r.date) && !party.includes(x));
  const kd = r.match?.kgDiff;
  return {
    listKey: DNO_LIST,
    rowKey,
    title: 'Tally delivery note – which order?',
    owner: 'Accounts + Dispatch',
    whatsWrong:
      r.state === 'PENDING'
        ? `This Tally delivery note is not linked to an order. ${r.match?.why ?? ''}`
        : r.state === 'NO_ORDER'
          ? `Marked "no order"${r.noOrderReason ? `: ${r.noOrderReason}` : ''}. Change it below if it is wrong.`
          : `Linked${o ? ` to PO ${o.po} (${o.client})` : ''} – ${r.linkedBy ?? ''}. Change it below if it is wrong.`,
    facts: [
      { label: 'Delivery note', value: `${r.no ?? '?'} · ${dmy(r.date)}` },
      { label: 'Party', value: `${r.party ?? 'not given'}${r.partyState ? ` · ${r.partyState}` : ' · state not known'}` },
      { label: 'Tally order ref', value: r.orderRef ?? '–' },
      { label: 'Vehicle', value: r.vehicle ?? '–' },
      { label: 'Items', value: r.items.join(', ') || '–' },
      { label: 'Weight (Tally)', value: kgTxt(r.kg) },
      { label: 'In the app', value: kd ? `app dispatch ${kgTxt(kd.appKg)} – kg differs by ${kd.diffPct > 0 ? '+' : ''}${kd.diffPct} %` : r.inApp ? 'app dispatch of the party around this date' : 'no app dispatch of the party around this date' },
    ],
    suggestions: cands.map((c) => ({
      choice: `o:${c.orderId}`,
      title: label(c.orderId),
      detail: `${DN_RULE_LABEL[c.rule]} – ${c.why} · score ${Math.round(c.score * 100)}`,
      ruleOk: true,
      ruleNote: null,
      score: c.score,
    })),
    creates: r.match?.refNotInApp ? [{ label: `Order ${r.match.refNotInApp} is not in the app`, href: '/accounts/sales-map', note: 'Create it from Tally on the sales map (never a duplicate); the note then links by its ref.' }] : [],
    state: (await fixStates(DNO_LIST)).get(rowKey),
    back: DNO_HREF,
    map: refLocked
      ? undefined
      : {
          label: 'Order of this delivery note',
          options: [...party, ...rest].slice(0, 400).map((x) => ({ value: String(x.id), label: label(x.id), hint: cands.some((c) => c.orderId === x.id) ? 'rule candidate' : party.includes(x) ? 'same party' : undefined })),
          suggested: r.orderId ? String(r.orderId) : cands[0] ? String(cands[0].orderId) : null,
          suggestedBy: r.orderId || cands.length ? 'rule' : null,
          help: 'Orders of the same party first (a PO dated after the note is not offered).',
        },
    notApplicable: refLocked ? undefined : { label: 'No order – sample, replacement, own use', ruleOk: false, ruleNote: 'No order – Admin confirms', placeholder: 'What was it (sample, replacement, inter-company, own use …)' },
  };
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const { d, r } = await dnoRow(rowKey);
  if (!r) throw new UserError('This delivery note is no longer in the list.');
  if (input.kind === 'na') {
    if (!input.reason) throw new UserError('Say what it was (sample, replacement, own use).');
    if (r.match?.rule === 'REF' && r.match.candidates.length) throw new UserError(`The Tally order ref "${r.orderRef}" names an order – it is never overridden.`);
    if (r.state === 'LINKED' || r.state === 'AUTO') await unlinkDn(rowKey, user, r);
    await saveFix({ listKey: DNO_LIST, rowKey, action: 'NOT_APPLICABLE', ruleOk: false, ruleNote: 'No order – Admin confirms', reason: input.reason, targetLabel: 'No order', owner: 'Accounts + Dispatch' }, user);
    return 'Marked: no order (Admin confirms).';
  }
  const raw = input.kind === 'suggestion' ? input.choice.replace(/^o:/, '') : input.kind === 'map' ? input.value : '';
  const orderId = Number(raw);
  const o = Number.isInteger(orderId) ? d.orders.get(orderId) : undefined;
  if (!o) throw new UserError('Choose the order.');
  await linkDn(rowKey, orderId, user);
  const ruleOk = !!r.match?.candidates.some((c) => c.orderId === orderId) || (!!r.party && sameParty(o.client, r.party));
  await saveFix({ listKey: DNO_LIST, rowKey, action: 'LINK', ruleOk, ruleNote: ruleOk ? null : 'Order of another party – Admin confirms', targetRef: String(orderId), targetLabel: `PO ${o.po}`, owner: 'Accounts + Dispatch' }, user);
  return `Linked to PO ${o.po}${ruleOk ? '' : ' – waits for Admin (another party)'}.`;
}

export const dnOrderProvider: FixProvider = {
  listKey: DNO_LIST,
  title: 'Tally delivery notes → orders',
  caps: ['accounts.edit', 'billing.edit'],
  load,
  apply,
  onUndo: async (rowKey, user, targetRef, action) => {
    const { r } = await dnoRow(rowKey);
    if (!r) return;
    if (action === 'LINK' && (r.state === 'LINKED' || r.state === 'AUTO') && String(r.orderId) === targetRef) await unlinkDn(rowKey, user, r);
  },
};
