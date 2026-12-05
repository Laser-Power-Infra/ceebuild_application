// Tally vs app, both ways (Puja 05-12-2026: "both way mapping krna h"; "gap page separate ni chahie – koi missing entry
// reflect as a pending entry under the respective sections"). One matcher for every level: a Tally voucher and an app
// record are the same when a document no. matches (invoice / challan / voucher; same party when both have one), else
// same party within a few days. Then kg is compared (tolerance from recon_settings). What is left on either side is a
// pending entry in the section that has to act. Nothing is entered here.
import { normNo } from '@/lib/dedupe';
import { sameParty } from '@/lib/stores/tallyIncoming';

export interface GapSide {
  key: string;
  date: string;
  party: string | null;
  /** Document nos. that can link the two sides (invoice, challan, voucher, LR). */
  docs: (string | null | undefined)[];
  kg: number | null;
  label: string;
  /** Extra text (section, order, item). */
  detail?: string | null;
}

export type PairStatus = 'OK' | 'SHORT' | 'OVER' | 'NO_KG';
export interface GapPair {
  tally: GapSide;
  app: GapSide[];
  tallyKg: number | null;
  appKg: number | null;
  diffPct: number | null;
  status: PairStatus;
  how: 'DOC' | 'PARTY_DATE';
}
export interface TwoWay {
  pairs: GapPair[];
  tallyOnly: GapSide[];
  appOnly: (GapSide & { waiting: boolean })[];
}

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const docSet = (s: GapSide) => new Set(s.docs.map((d) => normNo(d)).filter((d) => d.length >= 2));
const partyOk = (a: GapSide, b: GapSide) => !a.party || !b.party || sameParty(a.party, b.party);

/** kg of the app vs Tally in % of Tally (null when either is missing). */
export function kgStatus(tallyKg: number | null, appKg: number | null, tolPct: number): { diffPct: number | null; status: PairStatus } {
  if (!tallyKg || tallyKg <= 0 || appKg === null || appKg <= 0) return { diffPct: null, status: 'NO_KG' };
  const diffPct = Math.round(((appKg - tallyKg) / tallyKg) * 1000) / 10;
  return { diffPct, status: diffPct < -tolPct ? 'SHORT' : diffPct > tolPct ? 'OVER' : 'OK' };
}

/**
 * Match both ways. Several app records may belong to one Tally voucher (one invoice, two challans): their kg is summed.
 * `since`: Tally entries before the app's first entry of this kind are not pending (the app was not in use yet).
 * `waitDays`: an app entry younger than this with no Tally entry is "waiting" (bill not due yet), not pending.
 */
export function twoWay(tally: GapSide[], app: GapSide[], opt: { tolPct: number; dayWindow: number; since: string | null; today: string; waitDays: number }): TwoWay {
  const t = opt.since ? tally.filter((x) => x.date >= opt.since!) : tally;
  const used = new Set<string>();
  const byTally = new Map<string, { app: GapSide[]; how: GapPair['how'] }>();
  const tDocs = new Map(t.map((x) => [x.key, docSet(x)]));
  // 1) document no.
  for (const a of app) {
    const ad = docSet(a);
    if (!ad.size) continue;
    const hit = t.find((x) => partyOk(x, a) && [...ad].some((d) => tDocs.get(x.key)!.has(d)));
    if (!hit) continue;
    used.add(a.key);
    const cur = byTally.get(hit.key) ?? { app: [], how: 'DOC' as const };
    cur.app.push(a);
    byTally.set(hit.key, cur);
  }
  // 2) same party, nearest date within the window, Tally voucher not matched yet
  for (const a of app) {
    if (used.has(a.key) || !a.party) continue;
    const cands = t
      .filter((x) => !byTally.has(x.key) && x.party && sameParty(x.party, a.party) && days(x.date, a.date) <= opt.dayWindow)
      .sort((x, y) => days(x.date, a.date) - days(y.date, a.date));
    if (!cands.length) continue;
    used.add(a.key);
    byTally.set(cands[0].key, { app: [a], how: 'PARTY_DATE' });
  }
  const pairs: GapPair[] = [];
  for (const x of t) {
    const m = byTally.get(x.key);
    if (!m) continue;
    const appKg = m.app.some((a) => a.kg !== null) ? Math.round(m.app.reduce((s, a) => s + (a.kg ?? 0), 0) * 1000) / 1000 : null;
    pairs.push({ tally: x, app: m.app, tallyKg: x.kg, appKg, ...kgStatus(x.kg, appKg, opt.tolPct), how: m.how });
  }
  return {
    pairs,
    tallyOnly: t.filter((x) => !byTally.has(x.key)),
    appOnly: app.filter((a) => !used.has(a.key)).map((a) => ({ ...a, waiting: days(a.date, opt.today) < opt.waitDays })),
  };
}

export type StockStatus = 'OK' | 'DIFF' | 'TALLY_ONLY' | 'APP_ONLY';
/** Steel stock by section, both ways: Tally month-end kg vs the app's store stock kg. */
export function compareStock(tally: Map<string, number>, app: Map<string, number>, tolPct: number): { sectionKey: string; tallyKg: number | null; appKg: number | null; diffPct: number | null; status: StockStatus }[] {
  const keys = [...new Set([...tally.keys(), ...app.keys()])].sort();
  return keys.map((k) => {
    const tk = tally.get(k) ?? null;
    const ak = app.get(k) ?? null;
    if (tk === null || tk <= 0) return { sectionKey: k, tallyKg: tk, appKg: ak, diffPct: null, status: 'APP_ONLY' as const };
    if (ak === null || ak <= 0) return { sectionKey: k, tallyKg: tk, appKg: ak, diffPct: null, status: 'TALLY_ONLY' as const };
    const s = kgStatus(tk, ak, tolPct);
    return { sectionKey: k, tallyKg: tk, appKg: ak, diffPct: s.diffPct, status: s.status === 'OK' ? ('OK' as const) : ('DIFF' as const) };
  });
}
