// Job-work Bill Check from legacy data (Puja 06-12-2026): when a Tally T06 bill has no app challan behind it (no
// challan ref, or only a site name like "ARGES"), its Sent / Received come from the older records, in this order:
// app job-work challans → AD Report gate sheet (OUT = black sent, IN-OUT = galvanised / job-work material back) →
// server 242 job-work challans → Tally delivery notes / job-work movements.
// Match = same party, IN movements dated bill date − window (60 days) … bill date, total weight within ±tolerance (1 %)
// of the billed kg. Exactly one such set = auto-link ("Auto - legacy match"); several or none = Fix screen (Accounts).
// Also: bill rate increases per party + process between bill dates (tile on the page). Pure; tests in
// tests/jwLegacyMatch.test.ts. Window / tolerance come from acc_settings, never constants.

export type MoveSource = 'APP' | 'GATE' | 'SERVER' | 'TALLY';
export const MOVE_SOURCE_LABEL: Record<MoveSource, string> = { APP: 'App', GATE: 'Gate sheet', SERVER: 'Server', TALLY: 'Tally' };
/** Priority when the same challan is in several records (lower = preferred). */
export const MOVE_SOURCE_RANK: Record<MoveSource, number> = { APP: 0, GATE: 1, SERVER: 2, TALLY: 3 };
export const AUTO_LEGACY_LABEL = 'Auto - legacy match';

export interface Move {
  /** Stable id, e.g. GATE:1234 / TALLY:<guid>:0 / APP:G17. */
  id: string;
  source: MoveSource;
  dir: 'OUT' | 'IN';
  date: string;
  partyId: number | null;
  party: string | null;
  kg: number;
  challanNo: string | null;
  /** GALV = galvanising, JOBWORK = other job work, null = not known. */
  kind: 'GALV' | 'JOBWORK' | null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const day = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`) / 86400000;
const normChallan = (s: string | null) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');

/**
 * Challan refs of a Tally bill: a ref without any digit ("ARGES", "arges") is a site tag, not a challan no.
 */
export function splitChallanRefs(raw: string[]): { refs: string[]; siteTags: string[] } {
  const refs: string[] = [];
  const siteTags: string[] = [];
  for (const r of raw) {
    const t = r.trim();
    if (!t) continue;
    if (/\d/.test(t)) refs.push(t);
    else if (!siteTags.some((x) => x.toUpperCase() === t.toUpperCase())) siteTags.push(t.toUpperCase());
  }
  return { refs, siteTags };
}

/**
 * The same physical challan in several records (same party, direction, challan no., dates within 3 days) is kept
 * once, from the preferred source (App > Gate sheet > Server > Tally).
 */
export function dedupeMoves(moves: Move[], sameParty: (a: Move, b: Move) => boolean): Move[] {
  const sorted = [...moves].sort((a, b) => MOVE_SOURCE_RANK[a.source] - MOVE_SOURCE_RANK[b.source] || a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const kept: Move[] = [];
  for (const m of sorted) {
    const c = normChallan(m.challanNo);
    const dup = c && kept.some((k) => k.dir === m.dir && k.source !== m.source && normChallan(k.challanNo) === c && Math.abs(day(k.date) - day(m.date)) <= 3 && sameParty(k, m));
    if (!dup) kept.push(m);
  }
  return kept;
}

export interface BillForMatch {
  partyId: number | null;
  party: string;
  date: string;
  kg: number;
  kind: 'GALV' | 'JOBWORK';
}

export interface MatchSet {
  moves: Move[];
  kg: number;
  diffPct: number;
}

export type LegacyMatch =
  | { state: 'AUTO'; set: MatchSet; why: string }
  | { state: 'UNCLEAR'; sets: MatchSet[]; why: string }
  | { state: 'NONE'; near: Move[]; why: string };

const MAX_POOL = 40;
const MAX_RUN = 8;

/**
 * Receipts (IN) behind a bill: same party, dated bill date − windowDays … bill date, not used by another bill,
 * total kg within tolPct of the billed kg. Sets tried: one challan, then runs of consecutive challans (date order)
 * – the way job workers bill a period. Exactly one set = AUTO.
 */
export function matchBillToMoves(bill: BillForMatch, moves: Move[], o: { windowDays: number; tolPct: number; used?: Set<string>; partyOk: (m: Move) => boolean }): LegacyMatch {
  const to = day(bill.date);
  const from = to - o.windowDays;
  const pool = moves
    .filter((m) => m.dir === 'IN' && m.kg > 0 && !o.used?.has(m.id) && (m.kind === null || m.kind === bill.kind) && day(m.date) >= from && day(m.date) <= to && o.partyOk(m))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .slice(-MAX_POOL);
  if (!pool.length) return { state: 'NONE', near: [], why: `No receipt of this party in the ${o.windowDays} days before the bill` };
  if (!(bill.kg > 0)) return { state: 'NONE', near: pool.slice(-5), why: 'The Tally bill has no kg – weights cannot be compared' };
  const sets: MatchSet[] = [];
  const seen = new Set<string>();
  const tryRun = (run: Move[]) => {
    const kg = r3(run.reduce((a, m) => a + m.kg, 0));
    const diffPct = Math.abs(kg - bill.kg) / bill.kg * 100;
    const key = run.map((m) => m.id).join('+');
    if (diffPct <= o.tolPct + 1e-9 && !seen.has(key)) {
      seen.add(key);
      sets.push({ moves: run, kg, diffPct: Math.round(diffPct * 100) / 100 });
    }
  };
  for (let i = 0; i < pool.length; i++) for (let n = 1; n <= MAX_RUN && i + n <= pool.length; n++) tryRun(pool.slice(i, i + n));
  // Closest weight first, then the latest receipts (nearest the bill).
  sets.sort((a, b) => a.diffPct - b.diffPct || b.moves[b.moves.length - 1].date.localeCompare(a.moves[a.moves.length - 1].date) || a.moves.length - b.moves.length);
  if (sets.length === 1) return { state: 'AUTO', set: sets[0], why: `${sets[0].moves.length} receipt(s) ${sets[0].kg} kg vs billed ${bill.kg} kg (${sets[0].diffPct} %)` };
  if (sets.length > 1) return { state: 'UNCLEAR', sets: sets.slice(0, 8), why: `${sets.length} sets of receipts fit the billed ${bill.kg} kg within ${o.tolPct} %` };
  const near = [...pool].sort((a, b) => Math.abs(a.kg - bill.kg) - Math.abs(b.kg - bill.kg)).slice(0, 5);
  return { state: 'NONE', near, why: `Receipts of this party in the window do not add up to the billed ${bill.kg} kg within ${o.tolPct} %` };
}

/**
 * Black sent behind matched receipts: OUT movements of the same party from (first receipt − windowDays) to the last
 * receipt, oldest first, until the received weight (black basis) is covered. Shown with its source; not a challan link.
 */
export function sentFor(received: Move[], moves: Move[], o: { windowDays: number; partyOk: (m: Move) => boolean; receivedBlackKg: number }): Move[] {
  if (!received.length) return [];
  const dates = received.map((m) => day(m.date));
  const from = Math.min(...dates) - o.windowDays;
  const to = Math.max(...dates);
  const outs = moves.filter((m) => m.dir === 'OUT' && m.kg > 0 && day(m.date) >= from && day(m.date) <= to && o.partyOk(m)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const picked: Move[] = [];
  let kg = 0;
  for (const m of outs) {
    if (kg >= o.receivedBlackKg - 0.5) break;
    picked.push(m);
    kg += m.kg;
  }
  return picked;
}

/** Sources of a figure, in priority order ("Gate sheet + Tally"). */
export const sourcesOf = (ms: Move[]) => [...new Set(ms.map((m) => m.source))].sort((a, b) => MOVE_SOURCE_RANK[a] - MOVE_SOURCE_RANK[b]).map((s) => MOVE_SOURCE_LABEL[s]).join(' + ');

// ------------------------------------------------------------------ rate increases between bill dates

export interface BillRate {
  party: string;
  /** Process / rate class (e.g. GALVANISING, THREADING). */
  process: string;
  date: string;
  rate: number;
  billNo: string;
}

export interface RateStep {
  party: string;
  process: string;
  fromDate: string;
  fromRate: number;
  fromBill: string;
  toDate: string;
  toRate: number;
  toBill: string;
  pct: number;
}

/**
 * Every rise of the bill rate (Rs/kg) of a party + process above the tolerance: the earlier bill vs the next bill
 * with a different rate. `overall` = the earliest vs the latest bill per party + process when the latest is higher.
 */
export function rateIncreases(bills: BillRate[], tolPct: number): { steps: RateStep[]; overall: RateStep[] } {
  const by = new Map<string, BillRate[]>();
  for (const b of bills) {
    if (!(b.rate > 0)) continue;
    const k = `${b.party.toUpperCase().trim()}|${b.process.toUpperCase().trim()}`;
    by.set(k, [...(by.get(k) ?? []), b]);
  }
  const steps: RateStep[] = [];
  const overall: RateStep[] = [];
  const step = (a: BillRate, b: BillRate): RateStep => ({ party: a.party, process: a.process, fromDate: a.date, fromRate: a.rate, fromBill: a.billNo, toDate: b.date, toRate: b.rate, toBill: b.billNo, pct: Math.round(((b.rate - a.rate) / a.rate) * 10000) / 100 });
  for (const list of by.values()) {
    const s = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.billNo.localeCompare(b.billNo));
    for (let i = 1; i < s.length; i++) {
      const prev = s[i - 1];
      const cur = s[i];
      if ((cur.rate - prev.rate) / prev.rate * 100 > tolPct + 1e-9) steps.push(step(prev, cur));
    }
    const first = s[0];
    const last = s[s.length - 1];
    if (s.length > 1 && (last.rate - first.rate) / first.rate * 100 > tolPct + 1e-9) overall.push(step(first, last));
  }
  steps.sort((a, b) => b.toDate.localeCompare(a.toDate) || b.pct - a.pct);
  overall.sort((a, b) => b.pct - a.pct);
  return { steps, overall };
}
