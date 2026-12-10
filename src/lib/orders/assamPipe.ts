/**
 * Assam 300 NB pipe order (backlog 4.1, Puja 08/09-12-2026) – pure rules for the Maintenance job ASSAM_PIPE_REPORT_1012.
 *
 * Puja 08-12-2026: "what happened to my 300 NB order?" – balance 38 nos GI pipe 300 mm × 5.5 m against AIIB Assam POs
 * BA26Y-00001 / BD26Y-00001 (inspection call CCPL/0002/2026-27, "kindly arrange the fresh PO for these 38 Nos"); 38 pipes
 * 300 NB × 5,500 mm lie free in store. "Book a new order against my offer for the 300 NB pipe" – the offer named the
 * item only as "GI Pipe", sent to Laser Power for Assam; "the docket already exists – don't create a new one" (CEE-000547
 * was made by mistake on 08-12-2026); then "No, wait". So: search report first, book only on one clear target.
 *
 * Here: which text names the refs / a 300 NB pipe, Nos from Tally units, the balance arithmetic, the booking target
 * (existing order / new order on the offer docket / to confirm) and which store rows give the 38 pipes.
 * No DB, no I/O – tests/assamPipe.test.ts.
 */
import { poNoKey } from './poNumber';

export const PIPE_REFS = ['BA26Y-00001', 'BD26Y-00001'] as const;
export const PIPE_BALANCE_NOS = 38;
export const PIPE_LENGTH_MM = 5500;
export const PIPE_SECTION_KEY = 'PIPE300NB';
/** Docket made by mistake on 08-12-2026 (Puja: "the docket already exists") – never picked by the search. */
export const DUPLICATE_DOCKET = 'CEE-000547';
/** PO no. of a new order until the client's fresh PO comes (same convention as "PO AWAITED – ADV-33SETS"). */
export const NEW_PO_NO = 'PO AWAITED – ADV-300NB-38';
/** Mark the allocation is booked under when the order has no BOM line for the pipe (the offer's item name). */
export const PIPE_MARK = 'GI PIPE';
export const BRIEF_SOURCE =
  'Puja 08/09-12-2026 – inspection call CCPL/0002/2026-27: balance 38 nos GI pipe 300 mm × 5.5 m against PO BA26Y-00001 and BD26Y-00001 (AIIB Barpeta & Rangia-2 / Bongaigaon)';

const alnum = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The refs named in a text (letters / digits only, so "PO NO-BA26Y-00001" and "ba26y 00001" count); "BA26Y-000012" does not. */
export function refsIn(text: string | null | undefined, refs: readonly string[] = PIPE_REFS): string[] {
  const k = alnum(text);
  return refs.filter((r) => {
    const rk = alnum(r);
    for (let i = k.indexOf(rk); i >= 0; i = k.indexOf(rk, i + 1)) if (!/[0-9]/.test(k[i + rk.length] ?? '')) return true;
    return false;
  });
}

/** The PO no. itself is one of the refs (the duplicate-check key, "PO NO-" label dropped). */
export const isRefPo = (po: string | null | undefined, refs: readonly string[] = PIPE_REFS) => refs.some((r) => poNoKey(r) === poNoKey(po));

/** A 300 NB pipe named in a text: "Pipe 300 NB (medium)", "GI PIPE 300MM DIA 5.5M", "300 NB GI pipe", "pipe dia 300", key PIPE300NB. */
export function isPipe300(text: string | null | undefined): boolean {
  const t = String(text ?? '').toUpperCase().replace(/\s+/g, ' ');
  if (/PIPE ?300 ?NB/.test(t) || t.replace(/[^A-Z0-9]/g, '').includes(PIPE_SECTION_KEY)) return true;
  if (!/PIPE/.test(t)) return false;
  return /(?<![\d.])300 ?(?:MM|NB|N\.B|DIA|Ø|")/.test(t) || /(?:DIA\.?|Ø|NB) ?(?:OF )?300(?![\d.])/.test(t);
}

/** Earth electrode / earthing pipe (40 mm × 3 m sets) – never the 300 NB pipe. */
export const isEarthPipe = (text: string | null | undefined) => /EARTH|ELECTRODE/i.test(String(text ?? ''));

/** A GI pipe line (any size): "GI Pipe", "G.I. pipe", "galvanised pipe"; earthing pipes left out. */
export function isGiPipe(text: string | null | undefined): boolean {
  const t = String(text ?? '').toUpperCase();
  if (!/PIPE/.test(t) || isEarthPipe(t)) return false;
  return /\bG\.? ?I\b|GALV|HDG/.test(t);
}

const NOS_UNITS = new Set(['NOS', 'NO', 'NUMBER', 'NUMBERS', 'NUM', 'PCS', 'PC', 'PIECE', 'PIECES', 'EA', 'EACH']);
const M_UNITS = new Set(['M', 'MTR', 'MTRS', 'METER', 'METERS', 'METRE', 'METRES', 'RMT', 'RM']);

/** Pipes in a Tally / PO quantity: Nos as is, metres ÷ 5.5 m; kg / MT / set / blank are not turned into Nos (shown, not counted). */
export function pipeNos(qty: number | null | undefined, uom: string | null | undefined, lengthMm = PIPE_LENGTH_MM): { nos: number | null; how: string } {
  if (qty == null || !Number.isFinite(Number(qty))) return { nos: null, how: 'no qty' };
  const q = Number(qty);
  const u = alnum(uom);
  if (NOS_UNITS.has(u)) return { nos: q, how: `${q} Nos` };
  if (M_UNITS.has(u)) return { nos: r3(q / (lengthMm / 1000)), how: `${q} m ÷ ${lengthMm / 1000} m per pipe` };
  if (!u) return { nos: null, how: 'unit blank – not counted in Nos' };
  return { nos: null, how: `unit ${String(uom).trim()} – not counted in Nos` };
}

// ------------------------------------------------------------------ balance arithmetic

/** One quantity found for a ref, in the source's priority order (first source with a figure wins for that ref). */
export interface QtyFact {
  ref: string;
  source: string;
  nos: number | null;
  detail?: string;
}
export interface BalanceMethod {
  method: string;
  working: string;
  balance: number | null;
}
export interface BalanceResult {
  methods: BalanceMethod[];
  /** MATCH = every method that can be worked out gives the expected Nos; DIFFERS = one gives another figure. */
  verdict: 'MATCH' | 'DIFFERS' | 'NOT_COMPUTABLE';
  /** Nos to book: the expected figure on MATCH / NOT_COMPUTABLE (Puja's figure), null on DIFFERS. */
  nos: number | null;
  basis: string;
  /** Refs without any pipe figure in any source (left out of the sums). */
  noPipeRefs: string[];
}

/** Sum of the first source (in fact order) that has a figure for the ref; null when none. */
function firstSource(facts: QtyFact[], ref: string): { nos: number; source: string } | null {
  const mine = facts.filter((f) => f.ref === ref && f.nos != null);
  if (!mine.length) return null;
  const source = mine[0].source;
  return { nos: r3(mine.filter((f) => f.source === source).reduce((a, f) => a + Number(f.nos), 0)), source };
}

/**
 * Balance of the pipes against the refs, two ways: (A) PO qty − supplied (Tally invoices), (B) Tally sales-order pending.
 * A ref with no pipe figure anywhere is left out (listed); a ref with a supplied / pending figure but no PO qty makes
 * method A not workable. Expected = Puja's 38.
 */
export function balanceCheck(input: { ordered: QtyFact[]; supplied: QtyFact[]; pending: QtyFact[]; refs?: readonly string[]; expected?: number }): BalanceResult {
  const refs = input.refs ?? PIPE_REFS;
  const expected = input.expected ?? PIPE_BALANCE_NOS;
  const all = [...input.ordered, ...input.supplied, ...input.pending];
  const noPipeRefs = refs.filter((r) => !all.some((f) => f.ref === r && f.nos != null));
  const used = refs.filter((r) => !noPipeRefs.includes(r));
  const methods: BalanceMethod[] = [];
  if (used.length) {
    const parts: string[] = [];
    let total: number | null = 0;
    for (const r of used) {
      const o = firstSource(input.ordered, r);
      const s = firstSource(input.supplied, r);
      if (!o || !s) {
        parts.push(`${r}: ${o ? `PO ${o.nos} (${o.source})` : 'PO qty not found'} − ${s ? `${s.nos} supplied (${s.source})` : 'supplied not found'}`);
        total = null;
        continue;
      }
      parts.push(`${r}: ${o.nos} (${o.source}) − ${s.nos} (${s.source}) = ${r3(o.nos - s.nos)}`);
      if (total != null) total = r3(total + o.nos - s.nos);
    }
    methods.push({ method: 'PO qty − supplied (Tally invoices)', working: parts.join('; '), balance: total });
    const pend = used.map((r) => ({ r, p: firstSource(input.pending, r) }));
    if (pend.some((x) => x.p))
      methods.push({
        method: 'Tally sales order pending',
        working: pend.map((x) => `${x.r}: ${x.p ? `${x.p.nos} (${x.p.source})` : 'no pending figure'}`).join('; '),
        balance: pend.every((x) => x.p) ? r3(pend.reduce((a, x) => a + x.p!.nos, 0)) : null,
      });
  }
  const worked = methods.filter((m) => m.balance != null);
  if (worked.some((m) => m.balance !== expected))
    return { methods, verdict: 'DIFFERS', nos: null, basis: `Worked-out balance ${worked.map((m) => `${m.balance} (${m.method})`).join(' / ')} ≠ ${expected} nos of Puja's inspection call`, noPipeRefs };
  if (worked.length) return { methods, verdict: 'MATCH', nos: expected, basis: `${expected} nos = ${worked.map((m) => m.method).join(' and ')}`, noPipeRefs };
  return { methods, verdict: 'NOT_COMPUTABLE', nos: expected, basis: `${expected} nos as given by Puja (${BRIEF_SOURCE}) – not workable from PO / Tally figures`, noPipeRefs };
}

/** Open pipes of an order: ordered − billed (Tally invoices linked to it); null when the ordered qty is not known. */
export const openNos = (ordered: number | null, billed: number) => (ordered == null ? null : r3(ordered - billed));

// ------------------------------------------------------------------ orders found

export interface OrderFacts {
  orderId: number;
  po: string;
  client: string | null;
  state: string | null;
  project: string | null;
  remarks: string | null;
  cancelStatus: string | null;
  /** Item lines (order lines + PO lines). */
  lines: string[];
  /** Refs saved on the order (order_ref_aliases). */
  aliasRefs: string[];
  /** Refs of Tally vouchers linked to the order (tl_order_links). */
  linkedRefs: string[];
}
export interface OrderClass {
  /** CANDIDATE = may take the 38 nos; NEAR = Laser · Assam with a 300 NB pipe line; INFO = only named somewhere. */
  role: 'CANDIDATE' | 'NEAR' | 'INFO';
  live: boolean;
  exact: boolean;
  awaited: boolean;
  pipeLine: boolean;
  laserAssam: boolean;
  how: string[];
}

export const isAwaitedPo = (po: string | null | undefined) => /^\s*PO\s*AWAITED/i.test(String(po ?? ''));

/**
 * How an order relates to the pipe balance. Its own PO no. = a ref, or a "PO AWAITED" order naming the refs / with a
 * 300 NB pipe line = CANDIDATE. A ref only saved on / linked to an order with ANOTHER PO no. (AJ26Y-00002 had them by
 * mistake) never makes it a candidate – listed to check. Laser · Assam with a 300 NB pipe line = NEAR.
 */
export function classifyOrder(o: OrderFacts): OrderClass {
  const exact = isRefPo(o.po);
  const awaited = isAwaitedPo(o.po);
  const pipeLine = o.lines.some(isPipe300) || isPipe300(o.po) || isPipe300(o.remarks);
  const laserAssam = /LASER\s*POWER/i.test(o.client ?? '') && /ASSAM/i.test(`${o.state ?? ''} ${o.project ?? ''}`);
  const how: string[] = [];
  if (exact) how.push('PO no. is the ref');
  const inPo = refsIn(o.po);
  if (!exact && inPo.length) how.push(`PO no. names ${inPo.join(' / ')}`);
  const inRemarks = refsIn(o.remarks);
  if (inRemarks.length) how.push(`remarks name ${inRemarks.join(' / ')}`);
  if (o.aliasRefs.length) how.push(`ref saved on the order: ${[...new Set(o.aliasRefs)].join(' / ')}`);
  if (o.linkedRefs.length) how.push(`Tally invoices with ref ${[...new Set(o.linkedRefs)].join(' / ')} linked here`);
  if (pipeLine) how.push('300 NB pipe line');
  if (laserAssam) how.push('Laser · Assam');
  const named = inPo.length > 0 || inRemarks.length > 0 || o.aliasRefs.length > 0;
  const role = exact || (awaited && (named || pipeLine)) ? 'CANDIDATE' : pipeLine && laserAssam ? 'NEAR' : 'INFO';
  return { role, live: !o.cancelStatus, exact, awaited, pipeLine, laserAssam, how };
}

// ------------------------------------------------------------------ booking target

export interface OrderCand {
  orderId: number;
  po: string;
  role: OrderClass['role'];
  live: boolean;
  /** "PO AWAITED" order (booked ahead of the fresh PO). */
  awaited?: boolean;
  openNos: number | null;
}
export interface DocketCand {
  id: number;
  docketNo: string;
  party: string | null;
  /** SIZE = a GI pipe line naming 300 NB / 300 mm; PLAIN = a GI pipe line without a size ("GI Pipe"). */
  strength: 'SIZE' | 'PLAIN' | 'NONE';
  /** Laser Power party and Assam / AIIB on the docket. */
  laserAssam: boolean;
}
export type Target =
  | { kind: 'EXISTING'; orderId: number; po: string; why: string }
  | { kind: 'NEW'; docketId: number; docketNo: string; why: string }
  | { kind: 'CONFIRM'; reasons: string[] };

const docketKey = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();

/** The offer docket for a new order: named in the job box, else the one Laser · Assam docket with a 300 NB / plain GI pipe line. */
export function pickDocket(dockets: DocketCand[], named?: string | null): { docket: DocketCand | null; why: string } {
  if (named && named.trim()) {
    const d = dockets.find((x) => docketKey(x.docketNo) === docketKey(named));
    return d ? { docket: d, why: `docket ${d.docketNo} named in the job box` } : { docket: null, why: `docket ${named.trim()} (named in the job box) not found` };
  }
  const pool = dockets.filter((d) => d.laserAssam && docketKey(d.docketNo) !== DUPLICATE_DOCKET && d.strength !== 'NONE');
  for (const strength of ['SIZE', 'PLAIN'] as const) {
    const hit = pool.filter((d) => d.strength === strength);
    if (hit.length === 1) return { docket: hit[0], why: `only Laser · Assam docket with a ${strength === 'SIZE' ? '300 NB GI pipe' : '"GI Pipe"'} line` };
    if (hit.length > 1) return { docket: null, why: `${hit.length} Laser · Assam dockets with a ${strength === 'SIZE' ? '300 NB GI pipe' : '"GI Pipe"'} line (${hit.map((d) => d.docketNo).join(', ')}) – name one: docket=CEE-…` };
  }
  return { docket: null, why: `no Laser · Assam docket with a GI pipe offer found (${DUPLICATE_DOCKET} = duplicate draft of 08-12-2026, not used) – name it: docket=CEE-…` };
}

/**
 * One clear target or "to confirm" (nothing written). Live candidate orders with pipes open (or open unknown): one =
 * that order (enough open; open unknown only for a PO AWAITED order), several = confirm. None: a live near-match order
 * with pipes open = confirm (the 38 may be on it); else a NEW order needs the offer docket, the party, the state and a
 * balance that does not differ from 38.
 */
export function decideTarget(a: { orders: OrderCand[]; dockets: DocketCand[]; namedDocket?: string | null; balance: BalanceResult; party: string | null; state: string | null; need?: number }): Target {
  const need = a.need ?? PIPE_BALANCE_NOS;
  const open = (o: OrderCand) => o.live && (o.openNos == null || o.openNos > 0);
  const cands = a.orders.filter((o) => o.role === 'CANDIDATE' && open(o));
  if (cands.length > 1) return { kind: 'CONFIRM', reasons: [`${cands.length} live orders could take the balance: ${cands.map((o) => `${o.po} (${o.openNos ?? 'open qty unknown'})`).join(', ')} – say which`] };
  if (cands.length === 1) {
    const o = cands[0];
    if (o.openNos != null && o.openNos < need) return { kind: 'CONFIRM', reasons: [`${o.po} has ${o.openNos} nos open – less than the ${need} nos to allocate`] };
    // A PO-no. order whose pipe qty is not readable (e.g. lines in kg) is not taken blind; a PO AWAITED order is.
    if (o.openNos == null && !o.awaited) return { kind: 'CONFIRM', reasons: [`${o.po} is live but its open pipe qty cannot be worked out (PO / order lines not in Nos) – is the 38 nos on it?`] };
    return { kind: 'EXISTING', orderId: o.orderId, po: o.po, why: `live order ${o.po}${o.openNos != null ? ` (${o.openNos} nos open)` : ' (open qty not known)'} – no new order booked` };
  }
  const reasons: string[] = [];
  const near = a.orders.filter((o) => o.role === 'NEAR' && open(o));
  if (near.length) reasons.push(`live Laser · Assam order(s) with a 300 NB pipe line: ${near.map((o) => `${o.po} (${o.openNos ?? 'open qty unknown'})`).join(', ')} – is the 38 nos on it?`);
  if (a.balance.verdict === 'DIFFERS') reasons.push(a.balance.basis);
  const d = pickDocket(a.dockets, a.namedDocket);
  if (!d.docket) reasons.push(d.why);
  if (!a.party) reasons.push('party not found on the docket');
  if (!a.state) reasons.push('state not found (docket delivery state / the PO refs) – state is mandatory on every PO');
  if (reasons.length || !d.docket) return { kind: 'CONFIRM', reasons };
  return { kind: 'NEW', docketId: d.docket.id, docketNo: d.docket.docketNo, why: `new order ${NEW_PO_NO} on ${d.docket.docketNo} (${d.why}); no live order holds the balance` };
}

/** Rate on the offer line ("1,23,456.50" -> 123456.5); blank / zero / text = null (Puja 09-12-2026: leave blank). */
export function parseRate(price: string | number | null | undefined): number | null {
  if (price == null) return null;
  const n = Number(String(price).replace(/[,\s₹]|RS\.?/gi, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

// ------------------------------------------------------------------ store stock

export interface PipeStockRow {
  id: number;
  section: string;
  sectionKey: string;
  lengthMm: number;
  qty: number;
  location: string | null;
  kind: string;
  active: boolean;
  reservedIndentNo: string | null;
  notToCut: string | null;
  /** Pending request / allocation holding the row (text), null = none. */
  heldBy: string | null;
}
export type StockStatus = 'FREE' | 'RESERVED' | 'RESERVED_TO_TARGET' | 'HELD' | 'NOT_TO_CUT' | 'OTHER_LENGTH' | 'EMPTY';
export interface StockPick {
  /** CLEAR = free pipes cover the need; ALREADY = reserved to the target already; SHORT = fewer free; NONE = no free pipe. */
  verdict: 'CLEAR' | 'ALREADY' | 'SHORT' | 'NONE';
  take: { id: number; nos: number; kind: string }[];
  free: number;
  reserved: number;
  alreadyTarget: number;
  rows: { id: number; status: StockStatus; why: string }[];
}

/**
 * Which store rows give the pipes: 300 NB rows of exactly the pipe length, free (active, not reserved, not "Not to be
 * cut", no pending request on it). One free row covering the need is taken alone, else rows in id order. Rows reserved to
 * the target's stock indent (IND-<order>-STOCK) count as already allocated.
 */
export function pickPipeStock(rows: PipeStockRow[], opts: { need?: number; lengthMm?: number; targetIndent?: string | null } = {}): StockPick {
  const need = opts.need ?? PIPE_BALANCE_NOS;
  const len = opts.lengthMm ?? PIPE_LENGTH_MM;
  const out: StockPick['rows'] = [];
  const free: PipeStockRow[] = [];
  let reserved = 0;
  let alreadyTarget = 0;
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    if (!r.active || r.qty <= 0) out.push({ id: r.id, status: 'EMPTY', why: 'no pipes on the row' });
    else if (r.lengthMm !== len) out.push({ id: r.id, status: 'OTHER_LENGTH', why: `${r.lengthMm} mm, not ${len} mm` });
    else if (r.reservedIndentNo && opts.targetIndent && r.reservedIndentNo === opts.targetIndent) {
      alreadyTarget += r.qty;
      out.push({ id: r.id, status: 'RESERVED_TO_TARGET', why: `already reserved to ${r.reservedIndentNo}` });
    } else if (r.reservedIndentNo) {
      reserved += r.qty;
      out.push({ id: r.id, status: 'RESERVED', why: `reserved to ${r.reservedIndentNo}` });
    } else if (r.notToCut) out.push({ id: r.id, status: 'NOT_TO_CUT', why: `Not to be cut: ${r.notToCut}` });
    else if (r.heldBy) out.push({ id: r.id, status: 'HELD', why: r.heldBy });
    else {
      free.push(r);
      out.push({ id: r.id, status: 'FREE', why: 'free' });
    }
  }
  const freeNos = free.reduce((a, r) => a + r.qty, 0);
  const left = Math.max(0, need - alreadyTarget);
  if (left === 0) return { verdict: 'ALREADY', take: [], free: freeNos, reserved, alreadyTarget, rows: out };
  if (freeNos < left) return { verdict: freeNos > 0 ? 'SHORT' : 'NONE', take: [], free: freeNos, reserved, alreadyTarget, rows: out };
  const whole = free.filter((r) => r.qty >= left).sort((a, b) => a.qty - b.qty || a.id - b.id)[0];
  const take: StockPick['take'] = [];
  if (whole) take.push({ id: whole.id, nos: left, kind: whole.kind });
  else {
    let rest = left;
    for (const r of free) {
      if (rest <= 0) break;
      const n = Math.min(rest, r.qty);
      take.push({ id: r.id, nos: n, kind: r.kind });
      rest -= n;
    }
  }
  return { verdict: 'CLEAR', take, free: freeNos, reserved, alreadyTarget, rows: out };
}

/** Standard kg of the pipes (section master kg/m × length × nos); null without kg/m. */
export const pipeKg = (kgPerM: number | null | undefined, nos: number, lengthMm = PIPE_LENGTH_MM) => (kgPerM && kgPerM > 0 ? r3(kgPerM * (lengthMm / 1000) * nos) : null);
