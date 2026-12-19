// Unbilled dispatch check (Puja 06-12-2026, "Executed orders + Unbilled dispatch check" points 2–6).
// Material out = app dispatches / challans + gate sheet OUT (AD Report, lg_s6_movement) + Tally delivery notes /
// job-work OUT + server 242 challans (not loaded yet – shown as "not loaded", never 0). Each OUT is matched against
//   (a) a Tally sales invoice of the same party, dated the OUT date … + invoiceDays (15), or
//   (b) a return / job-work receipt (galvaniser, job worker, inter-company) of the same party, OUT date … + returnDays (60),
// by party + item / size + weight within tolPct (recon qty tolerance, 1 %). Galvanised returns may weigh more than the
// black sent: up to galvGainPct (zinc pick-up band) above. One fit = auto-link (recorded); several = the Fix screen.
// Unmatched = "Unbilled dispatch": 0 … awaitDays (7) = "Awaiting bill" (amber), older = "Unbilled dispatch – check"
// (red, owner Accounts + Dispatch). Windows / tolerances come from settings, never constants. Pure; tests in
// tests/unbilledDispatch.test.ts.

export type OutSource = 'APP' | 'GATE' | 'SERVER' | 'TALLY';
export const OUT_SOURCE_LABEL: Record<OutSource, string> = { APP: 'App', GATE: 'Gate sheet', SERVER: 'Server', TALLY: 'Tally' };
/** Preferred record when the same OUT is in several (lower = kept). */
const SOURCE_RANK: Record<OutSource, number> = { APP: 0, GATE: 1, SERVER: 2, TALLY: 3 };

/**
 * Unbilled dispatch is declared only on extra load from the factory (Puja 19-12-2026: "based on the extra load from
 * factory, not otherwise"): sends to a galvaniser / job worker are not dispatches – galvanised material often goes from
 * the galvaniser straight to site, so no return comes back – and are tracked on the galvanising / job-work balances.
 */
export const isFactoryDispatch = (k: OutKind): boolean => k !== 'GALV' && k !== 'JOBWORK';

/** SALE / SCRAP = a sales invoice is due; GALV / JOBWORK = a return is due; null = not known (either closes it). */
export type OutKind = 'SALE' | 'SCRAP' | 'GALV' | 'JOBWORK' | null;
export const OUT_KIND_LABEL: Record<string, string> = { SALE: 'Sale', SCRAP: 'Scrap sale', GALV: 'To galvaniser', JOBWORK: 'Job work', NONE: 'Not known' };

export interface OutMove {
  /** Stable id: APP:D12 / APP:G5 / APP:J7 / GATE:<challan key> / TALLY:DN:<guid> / TALLY:JW:<guid>. */
  id: string;
  source: OutSource;
  kind: OutKind;
  date: string;
  partyId: number | null;
  party: string | null;
  kg: number;
  vehicle: string | null;
  challanNo: string | null;
  /** Invoice no. written on the OUT (app dispatch), matched to the Tally voucher no. first. */
  invoiceNo: string | null;
  items: string[];
  orderId: number | null;
  /** ₹/kg for the value of the lot and where it came from (order rate, party's Tally rate …); null = no value. */
  rsPerKg: number | null;
  rateBasis: string | null;
}

export interface BillDoc {
  id: string;
  type: 'INVOICE' | 'RETURN';
  date: string;
  partyId: number | null;
  party: string | null;
  kg: number;
  items: string[];
  docNo: string | null;
  value: number | null;
  /** Source of a return (App / Gate sheet / Tally). */
  source: string;
}

export interface UnbilledSettings {
  invoiceDays: number;
  returnDays: number;
  tolPct: number;
  awaitDays: number;
  /** Galvanised return may weigh up to this % more than the black sent (zinc). */
  galvGainPct: number;
  /** Same OUT in two records: dates within this many days. */
  dupDays: number;
}

export interface Candidate {
  docs: BillDoc[];
  kg: number;
  diffPct: number;
  days: number;
  rule: string;
  why: string;
  /** Option only – never auto-linked; the user decides on Fix whether it closes the OUT (galvaniser → site, Puja 19-12-2026). */
  confirm?: boolean;
}

export type OutState = 'BILLED' | 'RETURNED' | 'MARKED' | 'AWAITING' | 'UNBILLED';
export const OUT_STATE_LABEL: Record<OutState, string> = {
  BILLED: 'Billed',
  RETURNED: 'Returned / job-work receipt',
  MARKED: 'Sample / replacement / inter-company',
  AWAITING: 'Awaiting bill',
  UNBILLED: 'Unbilled dispatch – check',
};

/** A decision already recorded for an OUT (fix record): linked docs, or marked with a reason. */
export interface OutLink {
  outId: string;
  kind: 'INV' | 'RET' | 'MARK';
  docIds: string[];
  label: string | null;
  by: string;
  pendingAdmin: boolean;
}

export interface OutResult {
  out: OutMove;
  state: OutState;
  /** The bill / return that closes it (auto by the rules, or a recorded link). */
  match: Candidate | null;
  /** Rules found it but it is not recorded yet (recorded by the next run). */
  autoNew: boolean;
  link: OutLink | null;
  candidates: Candidate[];
  ageDays: number;
  value: number | null;
  tone: 'green' | 'amber' | 'red' | 'grey';
  why: string;
}

const day = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`) / 86400000;
export const daysBetween = (a: string, b: string) => Math.round(day(b) - day(a));
const r1 = (n: number) => Math.round(n * 10) / 10;
export const normNo = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');

/** Vehicle no. in a free text ("… by WB 23 C 4567 …" -> WB23C4567). */
export function vehicleIn(text: string | null | undefined): string | null {
  const m = /\b([A-Z]{2})[\s-]?(\d{1,2})[\s-]?([A-Z]{1,3})[\s-]?(\d{3,4})\b/i.exec(String(text ?? ''));
  return m ? `${m[1]}${m[2]}${m[3]}${m[4]}`.toUpperCase() : null;
}

/** Size keys of an item text: "MS Angle 50x50x6" -> 50X50X6; "ISMC 100" -> ISMC100; "Flat 25 X 3" -> 25X3. */
export function sizeKeys(text: string | null | undefined): string[] {
  const t = String(text ?? '').toUpperCase();
  const out = new Set<string>();
  const num = (s: string) => String(Number(s));
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*[X*×]\s*(\d+(?:\.\d+)?)(?:\s*[X*×]\s*(\d+(?:\.\d+)?))?/g)) out.add([m[1], m[2], m[3]].filter(Boolean).map((x) => num(x!)).join('X'));
  for (const m of t.matchAll(/\b(ISMC|ISMB|ISJC|ISLB|ISA|MC|MB|NPB|PIPE|NB)\s*-?\s*(\d+(?:\.\d+)?)/g)) out.add(`${m[1] === 'MC' ? 'ISMC' : m[1] === 'MB' ? 'ISMB' : m[1]}${num(m[2])}`);
  return [...out];
}

/** Item / size check: blocks only when both sides name sizes and none is common. */
export function itemsFit(a: string[], b: string[]): boolean {
  const x = new Set(a.flatMap(sizeKeys));
  const y = b.flatMap(sizeKeys);
  if (!x.size || !y.length) return true;
  return y.some((k) => x.has(k));
}

/** Weight check; a galvanised return may be heavier than the black sent by up to galvGainPct. */
export function kgFits(outKg: number, docKg: number, s: Pick<UnbilledSettings, 'tolPct' | 'galvGainPct'>, galvReturn = false): boolean {
  if (outKg <= 0 || docKg <= 0) return false;
  const lo = outKg * (1 - s.tolPct / 100);
  const hi = outKg * (1 + (s.tolPct + (galvReturn ? s.galvGainPct : 0)) / 100);
  return docKg >= lo - 1e-9 && docKg <= hi + 1e-9;
}

/**
 * The same OUT in several records (App > Gate sheet > Server > Tally): same party, dates within dupDays, and the same
 * challan no. when both have one, else the same vehicle when both have one, else weight within tolPct. A kept OUT takes
 * at most one record of each other source, so two trucks of the same day stay two.
 */
export function dedupeOuts(outs: OutMove[], sameParty: (a: OutMove, b: OutMove) => boolean, s: Pick<UnbilledSettings, 'dupDays' | 'tolPct'>): { kept: OutMove[]; dropped: { id: string; keptId: string }[] } {
  const sorted = [...outs].sort((a, b) => SOURCE_RANK[a.source] - SOURCE_RANK[b.source] || a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const kept: { m: OutMove; took: Set<OutSource> }[] = [];
  const dropped: { id: string; keptId: string }[] = [];
  for (const m of sorted) {
    const hit = kept.find((k) => {
      if (k.m.source === m.source || k.took.has(m.source)) return false;
      if (Math.abs(day(k.m.date) - day(m.date)) > s.dupDays || !sameParty(k.m, m)) return false;
      const ca = normNo(k.m.challanNo);
      const cb = normNo(m.challanNo);
      if (ca && cb) return ca === cb;
      if (k.m.vehicle && m.vehicle) return normNo(k.m.vehicle) === normNo(m.vehicle) && kgFits(k.m.kg, m.kg, { tolPct: s.tolPct, galvGainPct: 0 });
      return kgFits(k.m.kg, m.kg, { tolPct: s.tolPct, galvGainPct: 0 });
    });
    if (hit) {
      hit.took.add(m.source);
      dropped.push({ id: m.id, keptId: hit.m.id });
    } else kept.push({ m, took: new Set() });
  }
  return { kept: kept.map((k) => k.m), dropped };
}

const wants = (k: OutKind): ('INVOICE' | 'RETURN')[] => (k === 'SALE' || k === 'SCRAP' ? ['INVOICE'] : k === 'GALV' || k === 'JOBWORK' ? ['RETURN'] : ['INVOICE', 'RETURN']);

/** Bills / returns that fit an OUT by the rules (unused docs only). Returns may add up over several receipts. */
export function candidatesFor(o: OutMove, docs: BillDoc[], used: Set<string>, s: UnbilledSettings, sameParty: (o: OutMove, d: BillDoc) => boolean): Candidate[] {
  const out: Candidate[] = [];
  const types = wants(o.kind);
  // (0) the invoice no. written on the OUT = the Tally voucher no. of the same party
  const inv = normNo(o.invoiceNo);
  if (inv && types.includes('INVOICE')) {
    const d = docs.find((x) => x.type === 'INVOICE' && !used.has(x.id) && normNo(x.docNo) === inv && sameParty(o, x));
    if (d) return [{ docs: [d], kg: d.kg, diffPct: r1(((d.kg - o.kg) / o.kg) * 100), days: daysBetween(o.date, d.date), rule: 'Invoice no.', why: `invoice no. ${d.docNo} written on the dispatch` }];
  }
  for (const t of types) {
    const win = t === 'INVOICE' ? s.invoiceDays : s.returnDays;
    const galv = t === 'RETURN' && o.kind === 'GALV';
    const pool = docs
      .filter((d) => d.type === t && !used.has(d.id) && sameParty(o, d) && itemsFit(o.items, d.items))
      .filter((d) => {
        const n = daysBetween(o.date, d.date);
        return n >= 0 && n <= win;
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    for (const d of pool)
      if (kgFits(o.kg, d.kg, s, galv))
        out.push({ docs: [d], kg: d.kg, diffPct: r1(((d.kg - o.kg) / o.kg) * 100), days: daysBetween(o.date, d.date), rule: t === 'INVOICE' ? 'Party + weight + date' : 'Return – party + weight + date', why: `${t === 'INVOICE' ? 'invoice' : 'receipt'} ${d.docNo ?? d.id} of ${d.date}, ${Math.round(d.kg)} kg` });
    // returns in parts: the first receipts in date order that add up to the OUT
    if (t === 'RETURN') {
      let sum = 0;
      const set: BillDoc[] = [];
      for (const d of pool) {
        set.push(d);
        sum += d.kg;
        if (set.length > 1 && kgFits(o.kg, sum, s, galv)) {
          out.push({ docs: [...set], kg: sum, diffPct: r1(((sum - o.kg) / o.kg) * 100), days: daysBetween(o.date, set[set.length - 1].date), rule: 'Return in parts', why: `${set.length} receipts up to ${set[set.length - 1].date}, ${Math.round(sum)} kg` });
          break;
        }
        if (sum > o.kg * (1 + (s.tolPct + (galv ? s.galvGainPct : 0)) / 100)) break;
      }
    }
  }
  // Galvaniser / job-work send gone straight to site (Puja 19-12-2026 "map both, and reflect as an option to consider it
  // a fix or not"): a sales invoice of any party within the return window, size fitting and weight within tolerance +
  // zinc gain, is offered as an option on Fix – never auto-linked, the user accepts it or not.
  if (o.kind === 'GALV' || o.kind === 'JOBWORK') {
    const galv = o.kind === 'GALV';
    for (const d of docs) {
      if (d.type !== 'INVOICE' || used.has(d.id) || !itemsFit(o.items, d.items)) continue;
      const n = daysBetween(o.date, d.date);
      if (n < 0 || n > s.returnDays || !kgFits(o.kg, d.kg, s, galv)) continue;
      out.push({ docs: [d], kg: d.kg, diffPct: r1(((d.kg - o.kg) / o.kg) * 100), days: n, rule: 'Direct to site – to confirm', why: `invoice ${d.docNo ?? d.id} of ${d.date} to ${d.party ?? '?'}, ${Math.round(d.kg)} kg – material may have gone from the ${galv ? 'galvaniser' : 'job worker'} to site`, confirm: true });
    }
  }
  return out;
}

/**
 * Matches every OUT: recorded links first (their docs are taken), then the rules oldest OUT first – exactly one
 * candidate = auto-link; several = Fix. OUTs dated before `from` (no Tally data yet) are left out by the caller.
 */
export function matchOuts(outs: OutMove[], docs: BillDoc[], links: Map<string, OutLink>, s: UnbilledSettings, today: string, sameParty: (o: OutMove, d: BillDoc) => boolean): OutResult[] {
  const used = new Set<string>();
  const byId = new Map(docs.map((d) => [d.id, d]));
  for (const l of links.values()) l.docIds.forEach((i) => used.add(i));
  const res: OutResult[] = [];
  for (const o of [...outs].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    const ageDays = Math.max(0, daysBetween(o.date, today));
    const value = o.rsPerKg != null ? Math.round(o.rsPerKg * o.kg) : null;
    const l = links.get(o.id) ?? null;
    if (l) {
      const ds = l.docIds.map((i) => byId.get(i)).filter((d): d is BillDoc => !!d);
      const kg = ds.reduce((t, d) => t + d.kg, 0);
      const match = ds.length ? { docs: ds, kg, diffPct: r1(((kg - o.kg) / o.kg) * 100), days: daysBetween(o.date, ds[ds.length - 1].date), rule: 'Recorded', why: l.label ?? '' } : null;
      const state: OutState = l.kind === 'MARK' ? 'MARKED' : l.kind === 'RET' ? 'RETURNED' : 'BILLED';
      res.push({ out: o, state, match, autoNew: false, link: l, candidates: [], ageDays, value, tone: l.pendingAdmin ? 'amber' : 'green', why: `${l.label ?? OUT_STATE_LABEL[state]} – ${l.by}${l.pendingAdmin ? ' (waits for Admin)' : ''}` });
      continue;
    }
    const cands = candidatesFor(o, docs, used, s, sameParty);
    // Options to confirm never auto-link; one rule fit among the others still does.
    const sure = cands.filter((c) => !c.confirm);
    if (sure.length === 1) {
      const c = sure[0];
      c.docs.forEach((d) => used.add(d.id));
      const state: OutState = c.docs[0].type === 'INVOICE' ? 'BILLED' : 'RETURNED';
      res.push({ out: o, state, match: c, autoNew: true, link: null, candidates: cands, ageDays, value, tone: 'green', why: `Auto – ${c.rule}: ${c.why}` });
      continue;
    }
    const red = ageDays > s.awaitDays;
    const what = wants(o.kind).map((t) => (t === 'INVOICE' ? `sales invoice (${s.invoiceDays} days)` : `return / job-work receipt (${s.returnDays} days)`)).join(' or ');
    res.push({
      out: o,
      state: red ? 'UNBILLED' : 'AWAITING',
      match: null,
      autoNew: false,
      link: null,
      candidates: cands,
      ageDays,
      value,
      tone: red ? 'red' : 'amber',
      why: cands.length ? `${cands.length} possible bills – pick the right one on Fix` : `No ${what} of the same party, weight ±${s.tolPct} % and size found`,
    });
  }
  return res;
}

export interface UnbilledSummary {
  lots: number;
  kg: number;
  value: number;
  /** Lots without a value (no order / party rate). */
  noValue: number;
  red: number;
  amber: number;
  autoNew: number;
}

/** Tile figures: every OUT still without a bill / return (amber + red). */
export function unbilledSummary(rows: OutResult[]): UnbilledSummary {
  // Declared only on extra load from the factory (Puja 19-12-2026); galvaniser / job-work sends are listed and mapped
  // (return or direct-to-site option) but not counted.
  const open = rows.filter((r) => (r.state === 'AWAITING' || r.state === 'UNBILLED') && isFactoryDispatch(r.out.kind));
  return {
    lots: open.length,
    kg: open.reduce((t, r) => t + r.out.kg, 0),
    value: open.reduce((t, r) => t + (r.value ?? 0), 0),
    noValue: open.filter((r) => r.value == null).length,
    red: open.filter((r) => r.state === 'UNBILLED').length,
    amber: open.filter((r) => r.state === 'AWAITING').length,
    autoNew: rows.filter((r) => r.autoNew).length,
  };
}
