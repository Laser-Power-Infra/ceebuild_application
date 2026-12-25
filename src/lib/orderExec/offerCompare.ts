/**
 * Contract review against the OFFER (Puja 05-12-2026): every row of the order copy (PO term or PO line) is
 * compared with what we offered (the docket's offer terms as frozen in the latest quotation, and the quoted
 * items). Rows that are not in our offer – PO lines for items we never quoted, PO terms the offer is silent
 * on, and other PO conditions – are ADDITIONAL POINTS: a flag that only Puja (Admin) accepts or not.
 *
 * "AI recommends" column: for each row the reason (logic) and what to do – accept the PO term, or send the
 * deviation proposed. Rule-based on the PO read once by AI – no new AI call. Pure module.
 */
import { compareRate } from '@/lib/po/checks';
import { normUnit } from '@/lib/po/normalise';
import { DECISION_LABEL, type Decision, type ProposedRow } from './contractReview';

/** Offer terms as printed on our quotation (docket at the latest frozen quotation). */
export interface OfferTerms {
  docketNo: string | null;
  quotedOn: string | null;
  price: string | null;
  payment: string | null;
  delivery: string | null;
  warranty: string | null;
  approval: string | null;
  inspection: string | null;
  deliveryLocation: string | null;
}

/** Which offer term a contract parameter is checked against (null = our offer does not cover it). */
export const OFFER_TERM_FOR: Record<string, keyof Omit<OfferTerms, 'docketNo' | 'quotedOn'> | null> = {
  priceBasis: 'price',
  freight: 'price',
  paymentTerms: 'payment',
  creditDays: 'payment',
  advancePct: 'payment',
  completionDate: 'delivery',
  deliverySchedule: 'delivery',
  warranty: 'warranty',
  inspection: 'inspection',
  testCertificates: 'inspection',
  drawingRef: 'approval',
  ldPenalty: null,
  pbgPct: null,
  sdPct: null,
  galvSpec: null,
};

/** SAME = PO = offer; DIFFERS; CHECK = wording differs, read both; NOT_IN_OFFER = additional; PO_SILENT; NO_OFFER = no quotation on file. */
export type OfferMatch = 'SAME' | 'DIFFERS' | 'CHECK' | 'NOT_IN_OFFER' | 'PO_SILENT' | 'NO_OFFER';

export const MATCH_LABEL: Record<OfferMatch, string> = {
  SAME: 'Same as offer',
  DIFFERS: 'Differs from offer',
  CHECK: 'Wording differs – read both',
  NOT_IN_OFFER: 'Additional – not in offer',
  PO_SILENT: 'PO silent – offer applies',
  NO_OFFER: 'No offer on file',
};

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Number + unit tokens ("45 days", "10 %", "12 months", "18 months") of a clause. */
export function termTokens(s: string): string[] {
  const out = new Set<string>();
  for (const m of s.replace(/,/g, '').matchAll(/(\d+(?:\.\d+)?)\s*(%|per\s*cent|days?|weeks?|months?|years?|yrs?)/gi)) {
    const u = m[2].toLowerCase();
    const unit = u.startsWith('per') || u === '%' ? '%' : u.startsWith('day') ? 'days' : u.startsWith('week') ? 'weeks' : u.startsWith('month') ? 'months' : 'years';
    out.add(`${Number(m[1])} ${unit}`);
  }
  return [...out];
}

const basisOf = (s: string) => (/ex[-\s]?works|exw/i.test(s) ? 'EXW' : /\bf\.?\s*o\.?\s*r\b|door\s*delivery|free\s+delivery|delivered/i.test(s) ? 'FOR' : null);

/** Longest period an offer's delivery promises, in days ("6-8 weeks" = 56). */
export function offerDays(s: string): number | null {
  let best: number | null = null;
  for (const m of s.replace(/,/g, '').matchAll(/(\d+)\s*(?:(?:-|to|–)\s*(\d+))?\s*(days?|weeks?|months?)/gi)) {
    const n = Number(m[2] ?? m[1]);
    const d = /^day/i.test(m[3]) ? n : /^week/i.test(m[3]) ? n * 7 : n * 30;
    best = best === null ? d : Math.max(best, d);
  }
  return best;
}

const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** One PO term against the offer. */
export function compareTerm(paramKey: string, poValue: string | null, offer: OfferTerms | null, ctx: { poDate?: string | null } = {}): { offerValue: string | null; match: OfferMatch; note: string | null } {
  if (!offer) return { offerValue: null, match: 'NO_OFFER', note: null };
  const key = OFFER_TERM_FOR[paramKey];
  const offerValue = key ? txt(offer[key]) || null : null;
  const po = txt(poValue);
  if (!po) return { offerValue, match: 'PO_SILENT', note: null };
  if (!offerValue) return { offerValue, match: 'NOT_IN_OFFER', note: null };

  if (paramKey === 'completionDate' && /^\d{4}-\d{2}-\d{2}/.test(po)) {
    const days = offerDays(offerValue);
    if (days === null || !ctx.poDate) return { offerValue, match: 'CHECK', note: null };
    const byOffer = addDays(ctx.poDate.slice(0, 10), days);
    return po.slice(0, 10) >= byOffer
      ? { offerValue, match: 'SAME', note: `PO date + offer ${days} days = ${byOffer}; PO completion ${po.slice(0, 10)} is not earlier` }
      : { offerValue, match: 'DIFFERS', note: `PO asks completion by ${po.slice(0, 10)}; our offer (${days} days from PO) gives till ${byOffer}` };
  }
  if (paramKey === 'creditDays' || paramKey === 'advancePct') {
    const n = Number(po.replace(/[^0-9.]/g, ''));
    const unit = paramKey === 'creditDays' ? 'days' : '%';
    const offered = termTokens(offerValue).filter((t) => t.endsWith(unit)).map((t) => Number(t.split(' ')[0]));
    if (!Number.isFinite(n) || !offered.length) return { offerValue, match: 'CHECK', note: null };
    return offered.includes(n) ? { offerValue, match: 'SAME', note: null } : { offerValue, match: 'DIFFERS', note: `PO ${n} ${unit}, offer ${offered.join(' / ')} ${unit}` };
  }
  if (paramKey === 'priceBasis' || paramKey === 'freight') {
    const a = basisOf(po);
    const b = basisOf(offerValue);
    if (a && b) return a === b ? { offerValue, match: 'SAME', note: null } : { offerValue, match: 'DIFFERS', note: `PO ${a === 'EXW' ? 'ex-works' : 'F.O.R.'}, offer ${b === 'EXW' ? 'ex-works' : 'F.O.R.'}` };
  }
  const np = norm(po);
  const no = norm(offerValue);
  if (np === no || (np.length > 3 && no.includes(np)) || (no.length > 3 && np.includes(no))) return { offerValue, match: 'SAME', note: null };
  const tp = termTokens(po);
  const to = termTokens(offerValue);
  if (tp.length && to.length) {
    const extra = tp.filter((t) => !to.includes(t));
    return extra.length ? { offerValue, match: 'DIFFERS', note: `PO ${tp.join(', ')} vs offer ${to.join(', ')}` } : { offerValue, match: 'SAME', note: null };
  }
  return { offerValue, match: 'CHECK', note: null };
}

/** What the "AI recommends" column shows, and the decision the "Accept AI" button sets. */
export interface Advice {
  /** Accept the PO term / send the deviation / Puja decides (additional point) / read both. */
  action: 'ACCEPT' | 'DEVIATION' | 'REJECT' | 'PUJA' | 'CHECK';
  /** Decision AI proposes (null = no proposal, read it). */
  decision: Decision | null;
  /** Additional point – only Puja (Admin) accepts or not. */
  additional: boolean;
  label: string;
  logic: string;
  /** Deviation text for the letter when the decision is Deviation / Reject. */
  comment: string | null;
}

const proposal = (d: Decision | null) => (d ? DECISION_LABEL[d].toLowerCase() : 'read and decide');
const actionLabel = (d: Decision | null) => (d === 'ACCEPT' ? 'Accept the PO term' : d === 'DEVIATION' ? 'Send the deviation proposed' : d === 'REJECT' ? 'Reject (not acceptable)' : 'Read and decide');

/** Advice for one PO term: offer first, then our standard (the std row from proposeRow). */
export function adviseTerm(std: ProposedRow, cmp: { offerValue: string | null; match: OfferMatch; note: string | null }): Advice {
  const stdWhy = std.aiComment ? ` Vs our standard: ${std.aiComment}` : std.decision === 'ACCEPT' ? ' Within our standard.' : '';
  const base = (action: Advice['action'], decision: Decision | null, logic: string, comment: string | null, additional = false): Advice => ({
    action,
    decision,
    additional,
    label: additional ? `Puja to decide – AI suggests: ${proposal(decision)}` : action === 'CHECK' ? `Read both – AI suggests: ${proposal(decision)}` : actionLabel(decision),
    logic: logic.trim(),
    comment,
  });
  switch (cmp.match) {
    case 'SAME':
      return base('ACCEPT', 'ACCEPT', `PO = our offer (${cmp.offerValue}).${cmp.note ? ` ${cmp.note}.` : ''}`, null);
    case 'PO_SILENT':
      if (std.decision === 'DEVIATION' && cmp.offerValue)
        return base('DEVIATION', 'DEVIATION', `Not stated in the PO – confirm our offer term in the letter.`, `Not stated in the PO. As per our offer: ${cmp.offerValue}.`);
      return base(std.decision === 'DEVIATION' ? 'DEVIATION' : 'ACCEPT', std.decision ?? 'ACCEPT', `Not stated in the PO – ${cmp.offerValue ? `our offer applies (${cmp.offerValue})` : 'our standard applies'}.`, std.aiComment);
    case 'DIFFERS':
      if (std.decision === 'ACCEPT') return base('ACCEPT', 'ACCEPT', `Differs from our offer (${cmp.offerValue})${cmp.note ? ` – ${cmp.note}` : ''}, but within our standard – acceptable.`, null);
      return base(
        'DEVIATION',
        'DEVIATION',
        `Differs from our offer${cmp.note ? ` (${cmp.note})` : ''} and outside our standard.${stdWhy}`,
        `PO: ${std.poValue ?? '–'}. As per our offer: ${cmp.offerValue}. We request the same.`,
      );
    case 'CHECK':
      return base('CHECK', std.decision, `Wording differs from our offer (${cmp.offerValue}) – read both.${stdWhy}`, std.aiComment);
    case 'NOT_IN_OFFER':
      return base('PUJA', std.decision, `Not in our offer – additional point.${stdWhy}`, std.aiComment, true);
    default:
      return base(std.decision === 'ACCEPT' ? 'ACCEPT' : std.decision === null ? 'CHECK' : 'DEVIATION', std.decision, `No offer on file – checked against our standard only.${stdWhy}`, std.aiComment);
  }
}

/** A PO line and the offer item it matched (latest frozen quotation of the docket). */
export interface PoLineIn {
  lineNo: number;
  description: string;
  qty: number | null;
  unit: string | null;
  unitRate: number | null;
  quotedItemId: number | null;
}
export interface OfferItemIn {
  itemId: number;
  name: string | null;
  qty: string | null;
  uom: string | null;
  price: string | null;
  uomOfQtn: string | null;
  wtPerSetKg?: number | null;
}

const money = (n: number | null) => (n === null ? '–' : n.toLocaleString('en-IN', { maximumFractionDigits: 2 }));

export const lineLabel = (l: Pick<PoLineIn, 'lineNo' | 'description'>) => `PO line ${l.lineNo}: ${l.description.slice(0, 70)}`;
export const linePoValue = (l: PoLineIn) => `${l.qty ?? '–'} ${l.unit ?? ''} @ Rs ${money(l.unitRate)}${l.unit ? `/${l.unit}` : ''}`.replace(/\s+/g, ' ').trim();
export const lineOfferValue = (it: OfferItemIn | null) =>
  it ? `${it.name ?? 'item'} · ${it.qty ?? '–'} ${it.uom ?? ''} @ Rs ${it.price ?? '–'}${it.uomOfQtn || it.uom ? `/${it.uomOfQtn ?? it.uom}` : ''}`.replace(/\s+/g, ' ').trim() : null;

/** Rate below the offer by more than this % is a deviation (rounding allowance). */
export const RATE_TOLERANCE_PCT = 0.5;

/** Advice for one PO line against the offer item. `offerOnFile` = the docket has a quotation. */
export function adviseLine(l: PoLineIn, it: OfferItemIn | null, offerOnFile: boolean): Advice & { match: OfferMatch } {
  const mk = (match: OfferMatch, action: Advice['action'], decision: Decision | null, logic: string, comment: string | null, additional = false) => ({
    match,
    action,
    decision,
    additional,
    label: additional ? `Puja to decide – AI suggests: ${proposal(decision)}` : action === 'CHECK' ? 'Read and decide' : actionLabel(decision),
    logic,
    comment,
  });
  if (!offerOnFile) return mk('NO_OFFER', 'CHECK', null, 'No offer on file – rate not checked against a quotation.', null);
  if (!it) return mk('NOT_IN_OFFER', 'PUJA', null, 'Item not in our offer – additional supply: price, drawing and lead time to be confirmed before accepting.', `${lineLabel(l)}: item not in our offer – to be priced and confirmed separately.`, true);
  const price = Number(String(it.price ?? '').replace(/[^0-9.]/g, ''));
  const cmp = Number.isFinite(price) && price > 0 ? compareRate({ unitRate: l.unitRate, unit: normUnit(l.unit), quotedRate: price, quotedUom: normUnit(it.uomOfQtn) ?? normUnit(it.uom), quotedWtKg: it.wtPerSetKg ?? null, quotedWtPer: normUnit(it.uom) }) : null;
  const qtyNote = (() => {
    const oq = Number(String(it.qty ?? '').replace(/[^0-9.]/g, ''));
    return l.qty !== null && Number.isFinite(oq) && oq > 0 && Math.abs(l.qty - oq) > 0.001 ? ` Qty ${l.qty} vs offer ${oq} (quantity may change – rate holds).` : '';
  })();
  if (!cmp) return mk('CHECK', 'CHECK', null, `Rate cannot be compared (PO ${l.unit ?? '?'} vs offer ${it.uomOfQtn ?? it.uom ?? '?'}, no unit weight) – check by hand.${qtyNote}`, null);
  if (cmp.diffPct < -RATE_TOLERANCE_PCT)
    return mk('DIFFERS', 'DEVIATION', 'DEVIATION', `PO rate ${cmp.diffPct}% below our offer (${cmp.basis}).${qtyNote}`, `${lineLabel(l)}: PO rate Rs ${money(l.unitRate)}/${l.unit ?? 'unit'} is below our offered Rs ${it.price}/${it.uomOfQtn ?? it.uom ?? 'unit'}. We request the rate as per our offer.`);
  return mk('SAME', 'ACCEPT', 'ACCEPT', `PO rate ${cmp.diffPct >= 0 ? '+' : ''}${cmp.diffPct}% vs our offer (${cmp.basis}) – acceptable.${qtyNote}`, null);
}

/** Other PO conditions (read from the PO or typed) are always additional points for Puja. */
export function adviseClause(): Advice {
  return {
    action: 'PUJA',
    decision: null,
    additional: true,
    label: 'Puja to decide',
    logic: 'PO condition not in our offer – Puja accepts or not; Reject / Deviation goes in the deviation letter.',
    comment: null,
  };
}

/** Row kind from its param key: PO line, other condition, or a standard term. */
export const rowKind = (r: { paramKey: string; isOtherTerm: boolean }): 'LINE' | 'CLAUSE' | 'TERM' => (r.paramKey.startsWith('LINE:') ? 'LINE' : r.isOtherTerm ? 'CLAUSE' : 'TERM');

/** Problem that blocks Puja's approval: additional points she has not decided, or null. */
export function additionalOpen(rows: { label: string; decision: string | null; additional: boolean }[]): string | null {
  const open = rows.filter((r) => r.additional && !r.decision);
  return open.length ? `Decide the additional points (not in our offer) first: ${open.map((r) => r.label).join(', ')}.` : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Contract review – GST, quantity variation and delivery state vs our offer (rule 77, Puja 25-12-2026: the PO is
// checked against every term of the offer, not only the rate). Offer side: GST % and allowed qty variation from
// exec_settings (OFFER_GST_PCT, OFFER_QTY_VAR_PCT), delivery state / place from the docket (freight was costed to it).
export interface ExtraTermInput {
  poGstPct: string | null;
  poQtyVariation: string | null;
  poState: string | null;
  poDeliveryAddress: string | null;
  offerGstPct: number | null;
  offerQtyVarPct: number | null;
  offerDeliveryState: string | null;
  offerDeliveryLocation: string | null;
}
export interface ExtraTermRow {
  paramKey: 'gstPct' | 'qtyVariation' | 'deliveryState';
  label: string;
  poValue: string | null;
  offerValue: string | null;
  match: OfferMatch;
  note: string | null;
}
const pctOf = (v: string | null) => {
  const m = String(v ?? '').match(/(\d+(?:\.\d+)?)\s*%?/);
  return m ? Number(m[1]) : null;
};
const stateKey = (v: string | null) => String(v ?? '').toUpperCase().replace(/[^A-Z]/g, '');
export function extraContractTerms(x: ExtraTermInput): ExtraTermRow[] {
  const rows: ExtraTermRow[] = [];
  {
    const po = pctOf(x.poGstPct);
    const off = x.offerGstPct;
    const offerValue = off === null ? null : `GST ${off}% extra`;
    const match: OfferMatch = po === null ? 'PO_SILENT' : off === null ? 'NOT_IN_OFFER' : Math.abs(po - off) < 0.01 ? 'SAME' : 'DIFFERS';
    rows.push({ paramKey: 'gstPct', label: 'GST', poValue: x.poGstPct, offerValue, match, note: match === 'DIFFERS' ? `PO GST ${po}%, our offer ${off}%` : null });
  }
  {
    const po = pctOf(x.poQtyVariation);
    const off = x.offerQtyVarPct;
    const offerValue = off === null ? null : `±${off}%`;
    const match: OfferMatch = po === null ? 'PO_SILENT' : off === null ? 'NOT_IN_OFFER' : po <= off + 1e-9 ? 'SAME' : 'DIFFERS';
    rows.push({ paramKey: 'qtyVariation', label: 'Quantity variation', poValue: x.poQtyVariation, offerValue, match, note: match === 'DIFFERS' ? `PO allows ±${po}%, our offer ±${off}%` : null });
  }
  {
    const po = x.poState || null;
    const off = x.offerDeliveryState || null;
    const offerValue = [off, x.offerDeliveryLocation].filter(Boolean).join(' – ') || null;
    const poValue = [po, x.poDeliveryAddress].filter(Boolean).join(' – ') || null;
    const match: OfferMatch = !po ? 'PO_SILENT' : !off ? 'NOT_IN_OFFER' : stateKey(po) === stateKey(off) ? 'SAME' : 'DIFFERS';
    rows.push({ paramKey: 'deliveryState', label: 'Delivery destination / state', poValue, offerValue, match, note: match === 'DIFFERS' ? `PO delivers to ${po}, our offer (freight) to ${off} – re-check freight` : null });
  }
  return rows;
}
