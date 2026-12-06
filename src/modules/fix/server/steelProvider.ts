import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { linkRules, matchScore, type FixModel, type FixSuggestion } from '@/lib/fix/core';
import { STEEL_GAP, type SteelGapLine } from '@/lib/finance/steelRecon';
import { sameParty, isSteelItem } from '@/lib/stores/tallyIncoming';
import { steelReconView } from '@/modules/finance/server/steelRecon';
import { reconSettings } from '@/modules/finance/server/reconcile';
import { partyResolver } from '@/modules/accounts/server/partyMap';
import { fixStates, saveFix } from './records';
import { saveItemMap, sectionOptions, suggestSection } from './itemMap';
import { copyTargetOf } from '@/lib/registers/copyTarget';
import { categoryLabel, genericFamily } from '@/lib/fix/genericSteel';
import type { FixInput, FixProvider } from './types';

// Fix screen for the steel stock gaps a–e (Puja 06-12-2026, Accounts > Tally entries & gaps / Management Review).
// a receipt not in Tally · b Tally purchase not in the factory / item not read as steel · d dispatch / sales · e scrap.
// Rules: a/b link = same party (party map) + invoice date within the PO wait days + kg within the recon tolerance;
// d/e link = same party, date ±3 days, qty ±1 %. Within the rules = applied at once ("Auto – within Puja rules");
// otherwise waits for Admin. f (unexplained) has no fix of its own.

const D_DAYS = 3;
const D_PCT = 1;
const dmy = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : 'date not given');
const kgTxt = (n: number) => `${Math.round(n).toLocaleString('en-IN')} kg`;

/** Which steel gap lines each role owns (Admin / Management / User see all). */
export const STEEL_OWNER_ROLES: Record<SteelGapLine['kind'], string[]> = {
  PURCHASE_NOT_IN_TALLY: ['Accounts'],
  TALLY_NOT_IN_FACTORY: ['Accounts', 'Purchase', 'Production'],
  CONSUMPTION_NOT_BOOKED: ['Accounts'],
  DISPATCH_DIFF: ['Accounts', 'Execution'],
  SCRAP_DIFF: ['Accounts'],
  UNEXPLAINED: [],
};
export const ownsSteelLine = (role: string, kind: SteelGapLine['kind']) => ['Admin', 'Management', 'User'].some((r) => role.includes(r)) || STEEL_OWNER_ROLES[kind].some((r) => role.includes(r));

async function context(rowKey: string) {
  const [v, rs, resolve, states] = await Promise.all([steelReconView(), reconSettings(), partyResolver(), fixStates('steel')]);
  const line = v.lines.find((l) => l.key === rowKey) ?? null;
  const open = v.lines.filter((l) => !l.closed && !l.beforeApp && !states.has(l.key) && l.key !== rowKey);
  const same = (a: string, b: string) => sameParty(resolve(a) ?? a, resolve(b) ?? b);
  return { v, rs, line, open, same, state: states.get(rowKey) };
}

function linkSuggestions(line: SteelGapLine, cands: SteelGapLine[], days: number, pct: number, same: (a: string, b: string) => boolean, what: (c: SteelGapLine) => string): FixSuggestion[] {
  return cands
    .map((c) => {
      const r = linkRules({ dateA: line.date, dateB: c.date, qtyA: line.kg, qtyB: c.kg, partyA: line.party, partyB: c.party, days, pct, sameParty: same });
      const dd = line.date && c.date ? Math.abs(Date.parse(line.date) - Date.parse(c.date)) / 86_400_000 : null;
      const qp = Math.max(line.kg, c.kg) > 0 ? (Math.abs(line.kg - c.kg) / Math.max(line.kg, c.kg)) * 100 : null;
      return {
        choice: `link:${c.key}`,
        title: what(c),
        detail: `${dmy(c.date)} · ${c.party ?? 'party not given'} · ${kgTxt(c.kg)}`,
        ruleOk: r.ok,
        ruleNote: r.ok ? null : r.breaks.join('; '),
        score: matchScore({ days: dd, qtyPct: qp, sameParty: line.party && c.party ? same(line.party, c.party) : null }),
      };
    })
    .filter((s) => s.score >= 0.35)
    .sort((a, b) => Number(b.ruleOk) - Number(a.ruleOk) || b.score - a.score)
    .slice(0, 5);
}

async function load(rowKey: string): Promise<FixModel | null> {
  const { rs, line, open, same, state } = await context(rowKey);
  if (!line) return null;
  const g = STEEL_GAP[line.kind];
  const ct = copyTargetOf(line.ref);
  const base: FixModel = {
    listKey: 'steel',
    rowKey,
    copies: ct ? [ct] : undefined,
    title: `${g.letter}. ${g.label}`,
    owner: line.owner,
    whatsWrong: line.note,
    facts: [
      { label: 'Date', value: dmy(line.date) },
      { label: 'Document', value: line.doc },
      { label: 'Party', value: line.party ?? 'not given' },
      { label: 'Quantity', value: kgTxt(line.kg) },
      ...(line.valueRs != null ? [{ label: 'Value', value: `₹${Math.round(line.valueRs).toLocaleString('en-IN')}` }] : []),
    ],
    suggestions: [],
    creates: [],
    state,
    back: '/accounts/tally?t=steel',
  };
  const ref = line.ref ?? '';
  if (line.kind === 'PURCHASE_NOT_IN_TALLY' && ref.startsWith('rc:')) {
    base.suggestions = linkSuggestions(line, open.filter((c) => c.kind === 'TALLY_NOT_IN_FACTORY' && c.ref?.startsWith('tp:')), rs.poWaitDays, rs.qtyTolPct, same, (c) => `Tally purchase ${c.doc.replace(/^Tally\s*/, '')}`);
    base.note = { label: 'Purchase to be booked in Tally', help: 'Accounts books the purchase voucher in Tally; the row closes by itself after the next Tally load.' };
    base.notApplicable = { label: 'Not our purchase (returned to supplier / entered twice)', ruleOk: false, ruleNote: 'Removing a factory receipt from the stock check needs Admin', placeholder: 'why, e.g. returned on challan …' };
  } else if (line.kind === 'TALLY_NOT_IN_FACTORY' && ref.startsWith('tp:')) {
    const id = BigInt(ref.slice(3));
    const p = await prisma.tlPurchase.findUnique({ where: { id }, select: { itemName: true, ledgerName: true, qty: true, uom: true, rate: true, supplierInvoiceNo: true } }).catch(() => null);
    const item = p?.itemName ?? p?.ledgerName ?? null;
    if (p) base.facts.push({ label: 'Tally item', value: item ?? 'not given' }, { label: 'Tally qty / rate', value: `${p.qty ?? '?'} ${p.uom ?? ''} @ ${p.rate ?? '?'}` });
    // A generic item ("MS FLAT") is never mapped to one size: it is category-only and counts as steel (Puja 06-12-2026).
    if (item && genericFamily(item)) base.facts.push({ label: 'Category (auto)', value: `${categoryLabel(genericFamily(item)!)} – size per voucher from the GRN` });
    if (/map the item/.test(line.note) && item && !genericFamily(item)) {
      const [opts, sug] = await Promise.all([sectionOptions(), suggestSection(item)]);
      const order = sug.sectionKey ? [sug.sectionKey, ...sug.others, ...opts.map((o) => o.sectionKey).filter((k) => k !== sug.sectionKey && !sug.others.includes(k))] : opts.map((o) => o.sectionKey);
      const lab = new Map(opts.map((o) => [o.sectionKey, o.label]));
      base.map = {
        label: `App section for the Tally item "${item}"`,
        options: order.map((k) => ({ value: k, label: lab.get(k) ?? k })),
        suggested: sug.sectionKey,
        suggestedBy: sug.by,
        help: `${sug.how ? `Suggested: ${sug.how}. ` : ''}Saved once, it applies to every voucher with this item name (and the same name written differently) from now on.`,
        notApplicableLabel: 'Not steel stock (consumable / service)',
      };
    }
    base.suggestions = linkSuggestions(line, open.filter((c) => c.kind === 'PURCHASE_NOT_IN_TALLY' && c.ref?.startsWith('rc:')), rs.poWaitDays, rs.qtyTolPct, same, (c) => `Factory ${c.doc}`);
    base.creates = [{ label: 'Enter the material receipt', href: '/receive?home=purchase&tab=enter', note: 'Stores enters the receipt; the row closes when it matches.' }];
    base.notApplicable = { label: 'Not steel stock / not received at the factory (direct to site)', ruleOk: !!item && !isSteelItem(item), ruleNote: item && !isSteelItem(item) ? null : 'Item reads as steel – Admin confirms', placeholder: 'why …' };
  } else if (line.kind === 'DISPATCH_DIFF') {
    if (/kg-per-/.test(line.note)) {
      base.suggestions = [{ choice: 'confirm', title: 'Billed in sets / pieces – the app kg is right', detail: 'Confirms the kg per set from the BOM for this bill; no kg difference is counted.', ruleOk: true, ruleNote: null, score: 1 }];
    } else {
      const other = ref.startsWith('inv:') ? 'ts:' : 'inv:';
      base.suggestions = linkSuggestions(line, open.filter((c) => c.kind === 'DISPATCH_DIFF' && c.ref?.startsWith(other)), D_DAYS, D_PCT, same, (c) => c.doc);
      base.creates = ref.startsWith('ts:') ? [{ label: 'Create dispatch entry', href: '/billing', note: 'Billing enters the dispatch / invoice; the row closes when it matches.' }] : [];
      let nonSteel = false;
      if (ref.startsWith('ts:')) {
        const s = await prisma.tlSales.findUnique({ where: { id: BigInt(ref.slice(3)) }, select: { voucherNo: true } }).catch(() => null);
        const items = s?.voucherNo ? await prisma.tlSales.findMany({ where: { voucherNo: s.voucherNo }, select: { itemName: true } }).catch(() => []) : [];
        nonSteel = items.length > 0 && items.every((i) => !isSteelItem(i.itemName));
        if (items.length) base.facts.push({ label: 'Tally items', value: [...new Set(items.map((i) => i.itemName ?? '?'))].slice(0, 4).join(', ') });
      }
      base.notApplicable = { label: 'Non-steel / service sale', ruleOk: nonSteel, ruleNote: nonSteel ? null : 'Bill items read as steel – Admin confirms', placeholder: 'reason …' };
    }
  } else if (line.kind === 'SCRAP_DIFF') {
    const other = ref.startsWith('sc:') ? 'tsc:' : 'sc:';
    base.suggestions = linkSuggestions(line, open.filter((c) => c.kind === 'SCRAP_DIFF' && c.ref?.startsWith(other)), D_DAYS, D_PCT, same, (c) => c.doc);
    base.creates = ref.startsWith('tsc:') ? [{ label: 'Enter the scrap sale', href: '/factory/scrap' }] : [];
    if (ref.startsWith('sc:')) base.note = { label: 'Scrap sale to be booked in Tally', help: 'Accounts books it in Tally; the row closes after the next Tally load.' };
    base.notApplicable = { label: 'Inter-company transfer / not a sale', ruleOk: false, ruleNote: 'Admin confirms', placeholder: 'which company, challan …' };
  } else if (line.kind === 'UNEXPLAINED') {
    base.whatsWrong = `${line.note}. Fix the lines a–e first; what is left is checked by a physical count.`;
    base.creates = [{ label: 'Open the stock check', href: '/receive?home=stock' }];
  } else {
    base.notApplicable = { label: 'Explained – not a stock difference', ruleOk: false, ruleNote: 'Admin confirms', placeholder: 'reason …' };
  }
  return base;
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const m = await load(rowKey);
  if (!m) throw new UserError('This gap is no longer in the list (fixed or changed after a new load).');
  if (m.state?.state === 'CLOSED' || m.state?.state === 'WAITING_ADMIN') throw new UserError('This gap already has a fix.');
  const owner = m.owner;
  if (input.kind === 'suggestion') {
    const s = m.suggestions.find((x) => x.choice === input.choice);
    if (!s) throw new UserError('That suggestion is no longer valid – reopen the Fix screen.');
    const also = s.choice.startsWith('link:') ? [s.choice.slice(5)] : [];
    const r = await saveFix({ listKey: 'steel', rowKey, alsoCloses: also, action: s.choice === 'confirm' ? 'CONFIRM' : 'LINK', ruleOk: s.ruleOk, ruleNote: s.ruleNote, targetRef: also[0] ?? null, targetLabel: s.title, owner, ai: !!s.ai }, user);
    return r.status === 'AUTO' ? `Linked – ${s.title} (Auto – within Puja rules). The gap is closed.` : `Linked – waiting for Admin (${s.ruleNote}).`;
  }
  if (input.kind === 'na') {
    if (!m.notApplicable) throw new UserError('Not applicable is not offered for this gap.');
    if (!input.reason) throw new UserError('Give the reason.');
    const r = await saveFix({ listKey: 'steel', rowKey, action: 'NOT_APPLICABLE', ruleOk: m.notApplicable.ruleOk, ruleNote: m.notApplicable.ruleNote, targetLabel: m.notApplicable.label, reason: input.reason, owner }, user);
    return r.status === 'AUTO' ? 'Marked not applicable (Auto – within Puja rules).' : 'Marked not applicable – waiting for Admin.';
  }
  if (input.kind === 'note') {
    if (!m.note) throw new UserError('No note for this gap.');
    await saveFix({ listKey: 'steel', rowKey, action: 'TALLY_TODO', ruleOk: true, noted: true, targetLabel: m.note.label, reason: input.reason, owner }, user);
    return `${m.note.label} – noted. The row closes after the next Tally load.`;
  }
  if (input.kind === 'map') {
    if (!m.map) throw new UserError('No mapping for this gap.');
    const item = /"(.*)"/.exec(m.map.label)?.[1] ?? '';
    const notSteel = input.value === '__NOT_STEEL__';
    const how = notSteel ? 'not steel stock (Fix screen)' : input.value === m.map.suggested ? `suggested by ${m.map.suggestedBy ?? 'rule'} (Fix screen)` : 'chosen on the Fix screen';
    const r = await saveItemMap({ itemName: item, sectionKey: notSteel ? null : input.value, notSteel, how }, user);
    // The AI's pick taken as it is: recorded for Puja's review (06-12-2026).
    if (!notSteel && input.value === m.map.suggested && m.map.suggestedBy === 'AI')
      await saveFix({ listKey: 'steel', rowKey, action: 'MAP', ruleOk: true, targetLabel: `Tally item "${item}" mapped to ${input.value}`, owner, ai: true }, user);
    return `Mapped "${item}" ${notSteel ? 'as not steel stock' : `to ${input.value}`} – applies to every voucher with this item${r.covered.length ? ` and ${r.covered.length} similar name(s)` : ''} from now on.`;
  }
  throw new UserError('Unknown fix.');
}

export const steelProvider: FixProvider = {
  listKey: 'steel',
  title: 'Tally vs factory – steel stock gaps',
  caps: ['accounts.edit', 'stock.edit', 'billing.edit'],
  load,
  apply,
};
