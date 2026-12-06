import 'server-only';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { OUT_KIND_LABEL, OUT_SOURCE_LABEL, OUT_STATE_LABEL, daysBetween, type BillDoc } from '@/lib/dispatch/unbilled';
import { UNBILLED_HREF, UNBILLED_LIST, unbilledRow } from '@/modules/dispatch/server/unbilled';
import { sameParty } from '@/lib/stores/tallyIncoming';
import { fixStates, saveFix } from './records';
import type { FixModel } from '@/lib/fix/core';
import type { FixInput, FixProvider } from './types';

// Fix screen of the Unbilled dispatch check (Puja 06-12-2026): Accounts / Dispatch link the Tally invoice, or the
// return / job-work receipt, of an OUT, or mark it as sample, replacement or inter-company (with a reason). A rule
// candidate (party + item / size + weight ± tolerance + date window) applies at once; anything else waits for Admin.

const dmy = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');
const kgTxt = (n: number | null | undefined) => (n == null ? '–' : `${Math.round(n).toLocaleString('en-IN')} kg`);
const rs = (n: number | null | undefined) => (n == null ? '–' : `₹${Math.round(n).toLocaleString('en-IN')}`);
const MARK_RE = /\b(sample|replacement|inter[\s-]?company|group company)\b/i;
const docLabel = (d: BillDoc) => `${d.type === 'INVOICE' ? 'Invoice' : 'Return'} ${d.docNo ?? '–'} · ${dmy(d.date)} · ${d.party ?? '–'} · ${kgTxt(d.kg)}${d.value != null ? ` · ${rs(d.value)}` : ''} (${d.source})`;

async function load(rowKey: string): Promise<FixModel | null> {
  const { d, r } = await unbilledRow(rowKey);
  if (!r) return null;
  const o = r.out;
  const s = d.settings;
  // dropdown: bills / returns of the same party from 7 days before the OUT to the return window after it
  const near = d.docs
    .filter((x) => sameParty(x.party, o.party) || (!!x.partyId && x.partyId === o.partyId))
    .filter((x) => {
      const n = daysBetween(o.date, x.date);
      return n >= -s.awaitDays && n <= Math.max(s.invoiceDays, s.returnDays);
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  const candIds = new Set(r.candidates.flatMap((c) => (c.docs.length === 1 ? [c.docs[0].id] : [])));
  return {
    listKey: UNBILLED_LIST,
    rowKey,
    title: 'Material out – which bill or return?',
    owner: 'Accounts + Dispatch',
    whatsWrong:
      r.state === 'AWAITING' || r.state === 'UNBILLED'
        ? `${OUT_STATE_LABEL[r.state]}: ${r.why}. Out ${r.ageDays} day(s) ago.`
        : `${OUT_STATE_LABEL[r.state]} – ${r.why}. Change it below if it is wrong.`,
    facts: [
      { label: 'Source', value: OUT_SOURCE_LABEL[o.source] },
      { label: 'Date out', value: dmy(o.date) },
      { label: 'Party', value: o.party ?? '–' },
      { label: 'Type', value: OUT_KIND_LABEL[o.kind ?? 'NONE'] },
      { label: 'Weight', value: kgTxt(o.kg) },
      { label: 'Vehicle', value: o.vehicle ?? '–' },
      { label: 'Challan / invoice no. on the OUT', value: [o.challanNo, o.invoiceNo].filter(Boolean).join(' / ') || '–' },
      { label: 'Items / sizes', value: o.items.join(', ') || '–' },
      { label: 'Value', value: r.value != null ? `${rs(r.value)} (${o.rateBasis})` : '– no order / party rate' },
    ],
    suggestions: r.candidates.map((c) => ({
      choice: `${c.docs[0].type === 'INVOICE' ? 'INV' : 'RET'}:${c.docs.map((x) => x.id).join('+')}`,
      title: c.docs.map(docLabel).join(' + '),
      detail: `${c.rule} – ${c.why}; weight ${c.diffPct >= 0 ? '+' : ''}${c.diffPct} %, ${c.days} day(s) after the OUT`,
      ruleOk: true,
      ruleNote: null,
      score: Math.max(0, 1 - Math.abs(c.diffPct) / 100 - c.days / 365),
    })),
    creates: [],
    state: (await fixStates(UNBILLED_LIST)).get(rowKey),
    back: UNBILLED_HREF,
    map: {
      label: 'Bill or return of this OUT (same party)',
      options: near.slice(0, 300).map((x) => ({ value: `${x.type === 'INVOICE' ? 'INV' : 'RET'}:${x.id}`, label: docLabel(x), hint: candIds.has(x.id) ? 'rule candidate' : undefined })),
      suggested: r.candidates[0]?.docs.length === 1 ? `${r.candidates[0].docs[0].type === 'INVOICE' ? 'INV' : 'RET'}:${r.candidates[0].docs[0].id}` : null,
      suggestedBy: r.candidates.length ? 'rule' : null,
      help: `Same party, ${s.awaitDays} days before to ${Math.max(s.invoiceDays, s.returnDays)} days after the OUT. Outside the rules (weight ±${s.tolPct} %, invoice ${s.invoiceDays} days, return ${s.returnDays} days) = Admin confirms.`,
    },
    notApplicable: { label: 'Sample / replacement / inter-company', ruleOk: false, ruleNote: 'Exception – Admin confirms', placeholder: 'Sample, Replacement or Inter-company – and why (e.g. "Replacement – against rejected lot of PO …")' },
  };
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const { d, r } = await unbilledRow(rowKey);
  if (!r) throw new UserError('This OUT is no longer in the list.');
  if (input.kind === 'na') {
    const reason = (input.reason ?? '').trim();
    const m = MARK_RE.exec(reason);
    if (!m) throw new UserError('Say which it is – Sample, Replacement or Inter-company – and why.');
    const what = /sample/i.test(m[1]) ? 'Sample' : /replacement/i.test(m[1]) ? 'Replacement' : 'Inter-company';
    await saveFix({ listKey: UNBILLED_LIST, rowKey, action: 'NOT_APPLICABLE', ruleOk: false, ruleNote: 'Exception – no bill / return expected; Admin confirms', reason, targetLabel: what, owner: 'Accounts + Dispatch' }, user);
    return `Marked as ${what.toLowerCase()} – waits for Admin.`;
  }
  const raw = input.kind === 'suggestion' ? input.choice : input.kind === 'map' ? input.value : '';
  const mm = /^(INV|RET):(.+)$/.exec(raw);
  if (!mm) throw new UserError('Choose the invoice or the return.');
  const ids = mm[2].split('+').filter(Boolean);
  const byId = new Map(d.docs.map((x) => [x.id, x]));
  const docs = ids.map((i) => byId.get(i));
  if (!docs.length || docs.some((x) => !x)) throw new UserError('That bill / return is not loaded any more.');
  // the same doc must not close another OUT already
  const taken = d.rows.find((x) => x.out.id !== rowKey && x.link && x.link.docIds.some((i) => ids.includes(i)));
  if (taken) throw new UserError(`That bill / return is already linked to the OUT of ${dmy(taken.out.date)} (${taken.out.party ?? '–'}, ${kgTxt(taken.out.kg)}).`);
  const ruleOk = r.candidates.some((c) => c.docs.length === ids.length && c.docs.every((x) => ids.includes(x.id)));
  const inv = mm[1] === 'INV';
  await saveFix(
    { listKey: UNBILLED_LIST, rowKey, action: 'LINK', ruleOk, ruleNote: ruleOk ? null : 'Not a rule fit (party / size / weight / date window) – Admin confirms', targetRef: `${mm[1]}:${ids.join('+')}`, targetLabel: `${inv ? 'Invoice' : 'Return'} ${docs.map((x) => x!.docNo ?? x!.id).join(', ')}`.slice(0, 300), owner: 'Accounts + Dispatch' },
    user,
  );
  return `${inv ? 'Invoice' : 'Return'} linked${ruleOk ? '' : ' – waits for Admin (outside the rules)'}.`;
}

export const unbilledProvider: FixProvider = {
  listKey: UNBILLED_LIST,
  title: 'Unbilled dispatch',
  caps: ['accounts.edit', 'dispatch.edit'],
  load,
  apply,
};
