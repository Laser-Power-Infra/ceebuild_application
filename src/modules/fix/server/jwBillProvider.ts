import 'server-only';
import { createHash } from 'crypto';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import type { FixModel } from '@/lib/fix/core';
import { geminiConfigured } from '@/lib/gemini';
import { accountsAiJson } from '@/lib/accounts/ai';
import { MOVE_SOURCE_LABEL, matchBillToMoves, type Move } from '@/lib/accounts/jwLegacyMatch';
import { billMatchView } from '@/modules/accounts/server/billMatch';
import { JW_LIST, jwLinks, loadJwMoves, partyTest } from '@/modules/accounts/server/jwLegacy';
import { fixStates, saveFix } from './records';
import type { FixInput, FixProvider } from './types';

// Fix screen of the Job-work Bill Check (Puja 06-12-2026: "iska mapping accounts se kro, tally krne m easy hoga"):
// Accounts picks the receipts (gate sheet / server / Tally / app) behind a Tally T06 bill that the rules could not
// link on their own. Rule candidates first (same party, bill date − window, weight within tolerance), the AI's pick
// on top when there are several. A pick within the tolerance applies at once ("Auto – within Puja rules"); outside
// it, or "no receipt", waits for Admin. Undo / reject frees the receipts again (links are read from the fix records).

const BACK = '/accounts/bill-match';
const dmy = (s: string) => s.split('-').reverse().join('-');
const mvTxt = (m: Move) => `${m.challanNo ?? 'no challan no.'} · ${dmy(m.date)} · ${Math.round(m.kg).toLocaleString('en-IN')} kg · ${MOVE_SOURCE_LABEL[m.source]}${m.party ? ` · ${m.party}` : ''}`;

async function ctx(rowKey: string) {
  const v = await billMatchView({ key: rowKey });
  const r = v.rows[0];
  if (!r) return null;
  const [mv, links] = await Promise.all([loadJwMoves(), jwLinks()]);
  const used = new Set<string>();
  for (const [k, l] of links) if (k !== rowKey) l.ids.forEach((i) => used.add(i));
  const ptest = partyTest(r.partyId, r.party);
  const res = matchBillToMoves({ partyId: r.partyId, party: r.party, date: r.date, kg: r.billedKg ?? 0, kind: r.kind === 'GALV' ? 'GALV' : 'JOBWORK' }, mv.moves, { windowDays: v.windowDays, tolPct: v.tol.qtyPct, used, partyOk: ptest });
  const to = Date.parse(r.date);
  const pool = mv.moves.filter((m) => m.dir === 'IN' && !used.has(m.id) && ptest(m) && Date.parse(m.date) <= to && Date.parse(m.date) >= to - v.windowDays * 86400000).sort((a, b) => b.date.localeCompare(a.date));
  return { v, r, mv, res, pool };
}

async function aiRank(r: { key: string; party: string; date: string; billedKg: number | null; billNo: string }, sets: Move[][]): Promise<{ index: number; why: string } | null> {
  if (!geminiConfigured() || sets.length < 2) return null;
  const list = sets.map((s, i) => `#${i}: ${s.map(mvTxt).join(' + ')}`);
  try {
    const { data } = await accountsAiJson<{ index: number | null; why: string | null }>({
      purpose: 'fix_suggest_jwbill',
      guardPurpose: 'fix_suggest',
      lite: true,
      hash: createHash('sha256').update(`${r.key}|${list.join(';')}`).digest('hex'),
      prompt: `A job worker / galvaniser's bill must be matched to the material it received back.
Bill ${r.billNo} dated ${r.date} from "${r.party}" for ${r.billedKg ?? '?'} kg.
Candidate sets of receipts (challan · date · kg · record · party):
${list.join('\n')}
Pick the ONE set this bill most likely covers (job workers usually bill the receipts just before the bill date, in one run), or null. One-line reason.`,
      schema: { type: 'object', properties: { index: { type: 'integer', nullable: true }, why: { type: 'string', nullable: true } }, required: ['index'] },
    });
    return data.index !== null && data.index !== undefined && data.index >= 0 && data.index < sets.length ? { index: data.index, why: data.why ?? 'AI pick' } : null;
  } catch {
    return null;
  }
}

const setsOf = (res: NonNullable<Awaited<ReturnType<typeof ctx>>>['res']): Move[][] => (res.state === 'UNCLEAR' ? res.sets.map((s) => s.moves) : res.state === 'AUTO' ? [res.set.moves] : res.near.map((m) => [m]));

async function load(rowKey: string): Promise<FixModel | null> {
  const c = await ctx(rowKey);
  if (!c) return null;
  const { r, res, pool, v } = c;
  const sets = setsOf(res);
  const ai = await aiRank(r, sets);
  const order = ai ? [ai.index, ...sets.map((_, i) => i).filter((i) => i !== ai.index)] : sets.map((_, i) => i);
  const billed = r.billedKg ?? 0;
  return {
    listKey: JW_LIST,
    rowKey,
    title: 'Job-work bill – which receipts?',
    owner: 'Accounts',
    whatsWrong: r.legacy?.state === 'LINKED' ? `Linked: ${r.legacy.why}. Change it below if it is wrong.` : `No app challan behind this Tally bill. ${r.legacy?.why ?? res.why}. Pick the receipts it covers.`,
    facts: [
      { label: 'Tally bill', value: `${r.billNo} · ${dmy(r.date)}` },
      { label: 'Party', value: r.party },
      { label: 'Type', value: r.kind === 'GALV' ? 'Galvanising' : 'Job work' },
      { label: 'Billed', value: `${billed ? `${Math.round(billed).toLocaleString('en-IN')} kg` : 'no kg'} · ₹${Math.round(r.billedAmount ?? 0).toLocaleString('en-IN')}` },
      { label: 'Challan field', value: [...r.challans, ...r.siteTags.map((t) => `${t} (site)`)].join(', ') || '–' },
      { label: 'Looked at', value: `receipts of this party ${v.windowDays} days before the bill, weight within ${v.tol.qtyPct} %` },
    ],
    suggestions: order.map((i, n) => {
      const s = sets[i];
      const kg = s.reduce((a, m) => a + m.kg, 0);
      const within = billed > 0 && (Math.abs(kg - billed) / billed) * 100 <= v.tol.qtyPct + 1e-9;
      return {
        choice: `s:${s.map((m) => m.id).join('+')}`,
        title: `${s.length} receipt(s), ${Math.round(kg).toLocaleString('en-IN')} kg`,
        detail: `${s.map(mvTxt).join(' + ')}${ai && n === 0 ? ` – AI: ${ai.why}` : ''}`,
        ruleOk: within,
        ruleNote: within ? null : `Weight differs from the bill by more than ${v.tol.qtyPct} % – Admin confirms`,
        score: within ? 1 - n * 0.01 : 0.5 - n * 0.01,
      };
    }),
    creates: [{ label: 'Receipt not in any record', href: '/execution/galvanising', note: 'Enter the IN challan in the app; the bill then matches by its challan no.' }],
    state: (await fixStates(JW_LIST)).get(rowKey),
    back: BACK,
    map: {
      label: 'One receipt of this party (last 60 days)',
      options: pool.slice(0, 200).map((m) => ({ value: m.id, label: mvTxt(m) })),
      suggested: sets[order[0]]?.length === 1 ? sets[order[0]][0].id : null,
      suggestedBy: ai ? 'AI' : sets.length ? 'rule' : null,
      help: 'For several receipts use a suggestion above. Sent / Received then show the record each figure comes from.',
    },
    notApplicable: { label: 'No receipt behind this bill', ruleOk: false, ruleNote: 'Bill without a receipt – Admin confirms', placeholder: 'Why (advance bill, rate difference, other site …)' },
  };
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const c = await ctx(rowKey);
  if (!c) throw new UserError('This bill is no longer in the list.');
  const { r, v, mv } = c;
  if (input.kind === 'na') {
    if (!input.reason) throw new UserError('Say why there is no receipt.');
    await saveFix({ listKey: JW_LIST, rowKey, action: 'NOT_APPLICABLE', ruleOk: false, ruleNote: 'Bill without a receipt – Admin confirms', reason: input.reason, targetLabel: 'No receipt', owner: 'Accounts' }, user);
    return 'Marked: no receipt (waits for Admin).';
  }
  const ids = input.kind === 'suggestion' ? input.choice.replace(/^s:/, '').split('+') : input.kind === 'map' ? [input.value] : [];
  const moves = ids.map((i) => mv.byId.get(i)).filter((m): m is Move => !!m);
  if (!moves.length || moves.length !== ids.length) throw new UserError('Choose the receipt(s).');
  const kg = moves.reduce((a, m) => a + m.kg, 0);
  const billed = r.billedKg ?? 0;
  const within = billed > 0 && (Math.abs(kg - billed) / billed) * 100 <= v.tol.qtyPct + 1e-9;
  // The AI's own pick is applied but stays in Puja's AI review list.
  const sets = setsOf(c.res);
  const top = input.kind === 'suggestion' ? await aiRank(r, sets) : null;
  const ai = !!top && sets[top.index].map((m) => m.id).join('+') === ids.join('+');
  await saveFix(
    { listKey: JW_LIST, rowKey, action: 'LINK', ruleOk: within, ruleNote: within ? null : `Receipts ${Math.round(kg)} kg vs billed ${Math.round(billed)} kg – outside ${v.tol.qtyPct} %`, targetRef: ids.join('+'), targetLabel: `${moves.length} receipt(s) ${Math.round(kg)} kg (${[...new Set(moves.map((m) => MOVE_SOURCE_LABEL[m.source]))].join(' + ')})`, owner: 'Accounts', ai },
    user,
  );
  return `Linked ${moves.length} receipt(s), ${Math.round(kg).toLocaleString('en-IN')} kg${within ? '' : ' – waits for Admin (weight outside tolerance)'}.`;
}

export const jwBillProvider: FixProvider = {
  listKey: JW_LIST,
  title: 'Job-work Bill Check – receipts from legacy records',
  caps: ['accounts.edit'],
  load,
  apply,
  // Links are read from the latest fix record, so an undone / rejected fix frees the receipts by itself.
  onUndo: async () => undefined,
};
