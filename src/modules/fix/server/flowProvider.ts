import 'server-only';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { linkRules, matchScore, type FixModel, type FixSuggestion } from '@/lib/fix/core';
import { sameParty } from '@/lib/stores/tallyIncoming';
import type { GapSide } from '@/lib/factory/tallyGaps';
import { flowGaps, FLOWS, type FlowKey } from '@/modules/finance/server/flowGaps';
import { reconSettings } from '@/modules/finance/server/reconcile';
import { fixStates, saveFix } from './records';
import type { FixInput, FixProvider } from './types';

// Fix screen for the Tally ↔ app flow gaps (Puja 06-12-2026): SO, PO, GRN, job-work out / bills, delivery notes,
// e-way, invoices, collections. Row key = <flow>|T|<tally key> (in Tally, not in the app), <flow>|A|<app key> (in the
// app, not in Tally), <flow>|D|<tally key> (both sides, figure differs). Link rules = same party, within the flow's
// day window, figure within the recon tolerance; within = Auto, else waits for Admin.

export const flowRowKey = (flow: FlowKey, side: 'T' | 'A' | 'D', key: string) => `${flow}|${side}|${key}`;
const dmy = (s: string | null | undefined) => (s ? s.slice(0, 10).split('-').reverse().join('-') : 'date not given');
const docs = (d: (string | null | undefined)[]) => [...new Set(d.filter(Boolean))].join(' · ') || 'none';

async function ctx(rowKey: string) {
  const [fk, side, ...rest] = rowKey.split('|');
  const key = rest.join('|');
  const def = FLOWS.find((f) => f.key === fk);
  if (!def || !['T', 'A', 'D'].includes(side)) return null;
  const [g, rs, states] = await Promise.all([flowGaps(def.key), reconSettings(), fixStates('flow')]);
  return { def, side: side as 'T' | 'A' | 'D', key, g, rs, states };
}

function suggest(row: GapSide, cands: GapSide[], days: number, pct: number, toKey: (c: GapSide) => string, isOpen: (k: string) => boolean): FixSuggestion[] {
  const same = (a: string, b: string) => sameParty(a, b);
  return cands
    .filter((c) => isOpen(toKey(c)))
    .map((c) => {
      const r = linkRules({ dateA: row.date, dateB: c.date, qtyA: row.kg, qtyB: c.kg, partyA: row.party, partyB: c.party, days, pct, sameParty: same });
      const dd = row.date && c.date ? Math.abs(Date.parse(row.date) - Date.parse(c.date)) / 86_400_000 : null;
      const qp = row.kg != null && c.kg != null && Math.max(row.kg, c.kg) > 0 ? (Math.abs(row.kg - c.kg) / Math.max(row.kg, c.kg)) * 100 : null;
      return { choice: `link:${toKey(c)}`, title: c.label, detail: `${dmy(c.date)} · ${c.party ?? 'party not given'} · docs ${docs(c.docs)}${c.kg != null ? ` · ${Math.round(c.kg).toLocaleString('en-IN')}` : ''}`, ruleOk: r.ok, ruleNote: r.ok ? null : r.breaks.join('; '), score: matchScore({ days: dd, qtyPct: qp, sameParty: row.party && c.party ? same(row.party, c.party) : null }) };
    })
    .filter((s) => s.score >= 0.35)
    .sort((a, b) => Number(b.ruleOk) - Number(a.ruleOk) || b.score - a.score)
    .slice(0, 5);
}

async function load(rowKey: string): Promise<FixModel | null> {
  const c = await ctx(rowKey);
  if (!c) return null;
  const { def, side, key, g, rs, states } = c;
  const days = def.key === 'rcpt' ? 3 : 5;
  const isOpen = (k: string) => !states.has(k);
  const unit = def.unit === '₹' ? '₹' : def.unit === 'kg' ? 'kg' : '';
  const fig = (v: number | null) => (v == null ? 'not given' : `${unit === '₹' ? '₹' : ''}${Math.round(v).toLocaleString('en-IN')}${unit === 'kg' ? ' kg' : ''}`);
  const base = (row: GapSide, title: string, what: string): FixModel => ({
    listKey: 'flow',
    rowKey,
    title: `${def.title}: ${title}`,
    owner: side === 'A' ? 'Accounts (Tally entry)' : def.appSection,
    whatsWrong: what,
    facts: [
      { label: 'Date', value: dmy(row.date) },
      { label: 'Entry', value: row.label },
      { label: 'Party', value: row.party ?? 'not given' },
      { label: 'Document nos.', value: docs(row.docs) },
      ...(row.detail ? [{ label: 'Detail', value: row.detail }] : []),
      ...(def.unit ? [{ label: def.unit === '₹' ? 'Amount' : 'Quantity', value: fig(row.kg) }] : []),
    ],
    suggestions: [],
    creates: [],
    state: states.get(rowKey),
    back: `/accounts/tally?t=${def.key}`,
  });
  if (side === 'T') {
    const t = g.r.tallyOnly.find((x) => x.key === key);
    if (!t) return null;
    const m = base(t, 'in Tally, not in the app', `${def.tallyName} is in Tally but the ${def.appName.toLowerCase()} is not in the app.`);
    m.suggestions = suggest(t, g.r.appOnly, days, rs.qtyTolPct, (a) => flowRowKey(def.key, 'A', a.key), isOpen);
    m.creates = [{ label: `Create the ${def.appName.toLowerCase()} (${def.appSection})`, href: def.appHref, note: 'The row closes when the entry matches.' }];
    m.notApplicable = { label: 'Not for the app (not our steel / service / duplicate in Tally)', ruleOk: false, ruleNote: 'Admin confirms', placeholder: 'reason …' };
    return m;
  }
  if (side === 'A') {
    const a = g.r.appOnly.find((x) => x.key === key);
    if (!a) return null;
    const m = base(a, 'in the app, not in Tally', `The ${def.appName.toLowerCase()} is in the app but the ${def.tallyName} is not in Tally.`);
    m.suggestions = suggest(a, g.r.tallyOnly, days, rs.qtyTolPct, (t) => flowRowKey(def.key, 'T', t.key), isOpen);
    m.note = { label: `${def.tallyName} to be booked in Tally`, help: 'Accounts books it in Tally; the row closes by itself after the next Tally load.' };
    m.notApplicable = { label: 'Not booked in Tally by design (sample / returnable / internal)', ruleOk: false, ruleNote: 'Admin confirms', placeholder: 'reason …' };
    return m;
  }
  const p = g.r.pairs.find((x) => x.tally.key === key);
  if (!p) return null;
  const m = base(p.tally, `${def.unit ?? 'figure'} differs`, `On both sides, but Tally has ${fig(p.tallyKg)} and the app ${fig(p.appKg)} (${p.diffPct} %).`);
  m.facts.push({ label: 'App entry', value: p.app.map((x) => x.label).join(', ') });
  m.suggestions = [{ choice: 'confirm', title: 'Difference explained (billed in sets / weighbridge / rounding)', detail: 'Both entries stay; the difference is accepted.', ruleOk: false, ruleNote: 'Accepting a difference needs Admin', score: 1 }];
  m.note = { label: 'Tally entry to be corrected', help: 'Accounts corrects the Tally voucher; the row closes after the next Tally load.' };
  m.creates = [{ label: `Correct the ${def.appName.toLowerCase()} (${def.appSection})`, href: def.appHref }];
  return m;
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const m = await load(rowKey);
  if (!m) throw new UserError('This row is no longer in the list (fixed or changed after a new load).');
  if (m.state?.state === 'CLOSED' || m.state?.state === 'WAITING_ADMIN') throw new UserError('This row already has a fix.');
  if (input.kind === 'suggestion') {
    const s = m.suggestions.find((x) => x.choice === input.choice);
    if (!s) throw new UserError('That suggestion is no longer valid – reopen the Fix screen.');
    const also = s.choice.startsWith('link:') ? [s.choice.slice(5)] : [];
    const r = await saveFix({ listKey: 'flow', rowKey, alsoCloses: also, action: s.choice === 'confirm' ? 'CONFIRM' : 'LINK', ruleOk: s.ruleOk, ruleNote: s.ruleNote, targetRef: also[0] ?? null, targetLabel: s.title, owner: m.owner }, user);
    return r.status === 'AUTO' ? `Linked – ${s.title} (Auto – within Puja rules). The row is closed.` : `Saved – waiting for Admin (${s.ruleNote}).`;
  }
  if (input.kind === 'na') {
    if (!m.notApplicable) throw new UserError('Not applicable is not offered here.');
    if (!input.reason) throw new UserError('Give the reason.');
    const r = await saveFix({ listKey: 'flow', rowKey, action: 'NOT_APPLICABLE', ruleOk: m.notApplicable.ruleOk, ruleNote: m.notApplicable.ruleNote, targetLabel: m.notApplicable.label, reason: input.reason, owner: m.owner }, user);
    return r.status === 'AUTO' ? 'Marked not applicable.' : 'Marked not applicable – waiting for Admin.';
  }
  if (input.kind === 'note') {
    if (!m.note) throw new UserError('No note here.');
    await saveFix({ listKey: 'flow', rowKey, action: 'TALLY_TODO', ruleOk: true, noted: true, targetLabel: m.note.label, reason: input.reason, owner: m.owner }, user);
    return `${m.note.label} – noted.`;
  }
  throw new UserError('Unknown fix.');
}

export const flowProvider: FixProvider = {
  listKey: 'flow',
  title: 'Tally ↔ app entries',
  caps: ['accounts.edit', 'billing.edit', 'purchase.edit', 'receipt.edit', 'orders.edit', 'dispatch.edit', 'galv.edit'],
  load,
  apply,
};
