import 'server-only';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import type { FixModel } from '@/lib/fix/core';
import { GALV_CHALLAN_BACK, GALV_CHALLAN_LIST, linkLotChallan, pendingLotMatches, tallyOutVouchers } from '@/modules/registers/server/galvTallyLink';
import { fixStates, saveFix } from './records';
import type { FixInput, FixProvider } from './types';

// Galvanising OUT lot "Challan pending – from Tally" with several Tally challans that fit (Puja 09-12-2026): pick the
// right Tally job-work OUT / delivery note. Row key = "g<lot id>". The challan no. typed by hand is Admin-only (on the
// Galvanising page, with a reason), never from here.

const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const kgTxt = (n: number | null | undefined) => (n == null ? '–' : `${n.toLocaleString('en-IN')} kg`);

async function load(rowKey: string): Promise<FixModel | null> {
  const id = Number(rowKey.replace(/^g/, ''));
  const { rows, settings } = await pendingLotMatches();
  const r = rows.find((x) => x.lot.id === id);
  if (!r) return null;
  return {
    listKey: GALV_CHALLAN_LIST,
    rowKey,
    title: `Galvanising OUT lot TP-G${id} – which Tally challan?`,
    owner: 'Factory + Accounts',
    whatsWrong: `${r.match.why}. The lot stays "Challan pending – from Tally" until one is picked (nothing else waits for it).`,
    facts: [
      { label: 'Galvaniser', value: r.lot.galvaniser },
      { label: 'OUT date', value: dmy(r.lot.date) },
      { label: 'Vehicle', value: r.lot.vehicleNo ?? '–' },
      { label: 'Kanta net', value: kgTxt(r.lot.slipNetKg) },
      { label: 'Computed kg (RM trail)', value: kgTxt(r.lot.rmTrailKg) },
      { label: 'Rule', value: `same galvaniser, ±${settings.days} days, kg ±${settings.tolPct} %` },
    ],
    suggestions: r.match.candidates.map((c) => ({
      choice: c.voucher.key,
      title: `Tally ${c.voucher.source === 'JOBWORK' ? 'job-work OUT' : 'delivery note'} ${c.voucher.no ?? '(no no.)'} dt ${dmy(c.voucher.date)}`,
      detail: `${c.voucher.party ?? ''} · ${kgTxt(c.voucher.kg)} (${c.kgDiffPct} % apart) · ${c.days} day(s) apart`,
      ruleOk: true,
      ruleNote: null,
      score: c.score / 100,
    })),
    creates: [],
    state: (await fixStates(GALV_CHALLAN_LIST)).get(rowKey),
    back: GALV_CHALLAN_BACK,
  };
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  if (input.kind !== 'suggestion') throw new UserError('Pick one of the Tally challans.');
  const id = Number(rowKey.replace(/^g/, ''));
  const v = (await tallyOutVouchers()).find((x) => x.key === input.choice);
  if (!v) throw new UserError('That Tally voucher is no longer there.');
  const m = await load(rowKey);
  if (!m?.suggestions.some((s) => s.choice === v.key)) throw new UserError('That Tally challan does not fit the lot (or is used by another lot).');
  const text = await linkLotChallan(id, { key: v.key, no: v.no ?? '', date: v.date, kg: v.kg }, { status: 'LINKED', source: `Fix – ${user.name}`, reason: 'picked on the Fix screen' }, user);
  await saveFix({ listKey: GALV_CHALLAN_LIST, rowKey, action: 'LINK', ruleOk: true, ruleNote: 'Tally challan within the rule, picked from several', targetRef: v.key, targetLabel: `Tally ${v.no ?? ''}`, owner: 'Factory + Accounts' }, user);
  return text;
}

export const galvChallanProvider: FixProvider = {
  listKey: GALV_CHALLAN_LIST,
  title: 'Galvanising OUT – challan from Tally',
  caps: ['galv.edit', 'billing.edit'],
  load,
  apply,
};
