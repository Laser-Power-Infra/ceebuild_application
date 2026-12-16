// Met from stock – allocated and planned on ISSUE of the RM indent (rule 237, Puja 11-12-2026: "Those indents met from
// stock will be auto allocated and issued production planning for the same"; same day: "indents not issued, still in
// Draft, are not to appear under RM indents and not to be offered / proposed against stock"). Pure part –
// tests/metFromStock.test.ts; the data side is src/modules/rm/server/metFromStock.ts (allocation on issue, undo) and
// src/modules/production/server/metFromStock.ts (cutting jobs + production cards, release through the normal path).
//  - A draft only SHOWS what would be met from stock: the stock-first match (global, by priority) is netted off the draft
//    and stored on it ("proposed – allocated on issue"); nothing is allocated, requested or planned for a draft.
//  - On Issue every proposed line is decided by rule, the SAME auto path as the stock-assign rule (rule 186): clear =
//    approved through the approval decision by "Auto (rule)" and kept in Puja's review (Fix list stockauto – not OK =
//    the stock goes back); anything unclear (UPCL-earmarked / kept stock, galvanised part, not open by the open-qty
//    netting, wastage above the limit, order not live / BOM not validated / supply hold) = a request pending for Puja
//    with the reasons, and the indent waits for her decision. Stock no longer free = the draft is out of date: nothing
//    is moved, "generate the indent again".
//  - Then the met-from-stock pieces go on production planning: cutting jobs (the stock-based plan) and order-wise
//    production cards on the allocated bars (cut lengths from the BOM, order + mark tag per cut), dated the next working
//    day; the card is released through the normal release path only when every gate passes (Satya's validation, a
//    machine per operation, approved drawing, drawing validation) – a gated card stays Draft with the reason shown.
import { markKey } from '@/lib/factory/readyParts';
import { proposalScrap } from '@/lib/production/stockPlanReduce';
import { ABS_GROUPS } from '@/lib/factory/absPartsReuse';
import { sourceWords, type MatchedAlloc } from './stockFirst';

export const MFS_RULE = 'Met from stock on issue (rule 237, Puja 11-12-2026)';
/** Text on a draft's from-stock line: the piece is only proposed until the indent is issued. */
export const ON_ISSUE = 'allocated on issue';
export const MFS_JOB = 'MET_FROM_STOCK_1112';

/** A proposed line stored on the draft (the open-stock match allocation + its source label). */
export interface ProposedLine extends MatchedAlloc {
  poNumber: string;
  partCode: string | null;
  grade: string | null;
  heatNo: string | null;
  nablOpen: boolean;
  verificationPending: boolean;
}

/** Proposed pieces as the planner nets them ("From stock" lines of the draft, source "… – allocated on issue"). */
export function proposedPieces(mine: Pick<MatchedAlloc, 'markNo' | 'cutLengthMm' | 'pcs' | 'sectionKey' | 'sourceKind' | 'sourceLabel' | 'sourceLengthMm' | 'sourceId'>[]) {
  return mine.map((a) => ({ markNo: a.markNo, lengthMm: a.cutLengthMm, pcs: a.pcs, sectionKey: a.sectionKey, source: `${sourceWords(a.sourceKind, a.sourceLabel, { sectionKey: a.sectionKey, lengthMm: a.sourceLengthMm, sourceId: a.sourceId })} – ${ON_ISSUE}` }));
}

// ------------------------------------------------------------------ earmarks

/** PO keys of the UPCL orders the galvanised parts brief earmarks stock for (ABS_GROUPS, Puja 09-12-2026). */
export const UPCL_PO_KEYS: readonly string[] = [...new Set(ABS_GROUPS.filter((g) => g.key.startsWith('UPCL')).flatMap((g) => g.poKeys))];

const alnum = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** "UPCL-earmarked stock …" when the row's note / label / location names UPCL or a UPCL PO, else null. */
export function upclEarmark(text: string | null | undefined): string | null {
  const t = alnum(text);
  if (!t) return null;
  const po = UPCL_PO_KEYS.find((k) => t.includes(k));
  if (po) return `UPCL-earmarked stock (${po})`;
  return /UPCL/.test(t) ? 'UPCL-earmarked stock' : null;
}

/** Galvanised made part ([GALVANISED]): assigned by the rule like other ready stock (rule 255, Puja 16-12-2026); only a piece shorter than the BOM goes to Puja. */
export const isGalvanisedText = (text: string | null | undefined) => String(text ?? '').toUpperCase().includes('[GALVANISED]');

/** Pieces that may be entered twice, held for one order until the yard count (CUT_PIECE_HOLD_1612, Puja 16-12-2026). */
const RECHECK_TAG = '[RECHECK]';
export const isRecheckHeld = (note: string | null | undefined, countPending = true) => countPending && String(note ?? '').includes(RECHECK_TAG);
export const recheckNote = (po: string, before: string | null | undefined) => `${RECHECK_TAG} [KEEP FOR ${po}] held until the yard count (may be entered twice)${before ? ` · ${before}` : ''}`.slice(0, 1000);

// ------------------------------------------------------------------ decision

export const sourceKey = (kind: string, id: number) => `${kind === 'CUT_PIECE' ? 'C' : 'S'}|${id}`;
/** Units a line takes of its source: bars (store bar / offcut) or pieces (cut piece / finished part). */
export const unitsOf = (l: Pick<MatchedAlloc, 'sourceKind' | 'bars' | 'pcs'>) => (l.sourceKind === 'CUT_PIECE' ? l.pcs : l.bars);

export interface MfsFacts {
  /** Free units now per source key (sourceKey): bars of a store row / pieces of a cut-piece row; absent = not free. */
  freeNow: Map<string, number>;
  /** Open (uncovered) pieces now per BOM piece of the order (the open-stock needs: BOM − cut − cards − reserved − allocated). */
  openNow: Map<number, number>;
  order: { live: boolean; bomStatus: string | null; supplyHoldMarks: string[] };
  /** Wastage above this % goes to Puja (plan_settings.stock_assign_auto_max_scrap_pct, default 5 – the stock-assign rule). */
  maxScrapPct: number;
  /** Earmark / kept note per source key (UPCL, kept row) – Puja decides. */
  earmark: Map<string, string>;
  /** Source keys that are galvanised made parts. */
  galvanised: Set<string>;
}

export type MfsVerdict = 'AUTO' | 'PUJA' | 'GONE';
export interface MfsDecision<L> {
  line: L;
  verdict: MfsVerdict;
  reasons: string[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Decide every proposed line. GONE = its source no longer has the units the draft counted (all lines of the source);
 * PUJA = something unclear (reasons); AUTO = clear. Lines of one BOM piece are checked together against its open qty.
 */
export function decideMetFromStock<L extends Pick<MatchedAlloc, 'sourceKind' | 'sourceId' | 'bars' | 'pcs' | 'markNo' | 'cutLengthMm' | 'sourceLengthMm' | 'leftoverMm' | 'kg'> & { bomPieceId: number; sourceLabel?: string }>(lines: L[], f: MfsFacts): MfsDecision<L>[] {
  const want = new Map<string, number>();
  for (const l of lines) want.set(sourceKey(l.sourceKind, l.sourceId), (want.get(sourceKey(l.sourceKind, l.sourceId)) ?? 0) + unitsOf(l));
  const asked = new Map<number, number>();
  for (const l of lines) asked.set(l.bomPieceId, (asked.get(l.bomPieceId) ?? 0) + l.pcs);
  const holds = new Set(f.order.supplyHoldMarks.map(markKey));
  return lines.map((l) => {
    const k = sourceKey(l.sourceKind, l.sourceId);
    const free = f.freeNow.get(k) ?? 0;
    if (free < (want.get(k) ?? 0)) {
      const unit = l.sourceKind === 'CUT_PIECE' ? 'pcs' : 'bars';
      return { line: l, verdict: 'GONE' as const, reasons: [`${l.sourceLabel ?? `stock #${l.sourceId}`}: ${free} ${unit} free now, the draft counted ${want.get(k)}`] };
    }
    const reasons: string[] = [];
    const em = f.earmark.get(k);
    if (em) reasons.push(`${em} – Puja decides`);
    if (f.galvanised.has(k) && l.sourceLengthMm < l.cutLengthMm) reasons.push(`Galvanised made part ${l.cutLengthMm - l.sourceLengthMm} mm shorter than the BOM – QC check, Puja decides`);
    if (!f.order.live) reasons.push('Order not live');
    if (f.order.bomStatus !== 'CORRECT') reasons.push(f.order.bomStatus ? 'BOM not validated (draft)' : 'No BOM');
    if (holds.has(markKey(l.markNo))) reasons.push(`Supply hold on ${l.markNo} – client confirmation awaited`);
    const open = f.openNow.get(l.bomPieceId) ?? 0;
    const a = asked.get(l.bomPieceId) ?? 0;
    if (a > open) reasons.push(`Not open: ${l.markNo} ${l.cutLengthMm} mm – ${a} pcs from stock, open ${open}`);
    const sc = proposalScrap({ ...l, kg: l.kg ?? null });
    if (sc.scrapPct > f.maxScrapPct) reasons.push(`Wastage ${r1(sc.scrapPct)} % > ${f.maxScrapPct} %`);
    return { line: l, verdict: reasons.length ? ('PUJA' as const) : ('AUTO' as const), reasons };
  });
}

/** Rule text written on an auto-approved request (and in edit_logs). */
export function autoRuleText(maxScrapPct: number): string {
  return `Auto-approved (${MFS_RULE}): stock still free as on the draft, pieces within the open qty, wastage ≤ ${maxScrapPct} %, live order with validated BOM, no supply hold, not earmarked`;
}

/** The reasons of the lines going to Puja, one per distinct reason (short). */
export function pujaReasons(ds: { reasons: string[] }[], max = 6): string {
  const all = [...new Set(ds.flatMap((d) => d.reasons))];
  return `${all.slice(0, max).join('; ')}${all.length > max ? ` (+${all.length - max} more)` : ''}`;
}

/** pcs / distinct marks of a set of lines. */
export function linesSummary(ls: Pick<MatchedAlloc, 'markNo' | 'pcs'>[]): { pcs: number; marks: number; text: string } {
  const pcs = ls.reduce((a, l) => a + l.pcs, 0);
  const marks = new Set(ls.map((l) => markKey(l.markNo))).size;
  return { pcs, marks, text: `${plural(pcs, 'pc', 'pcs')} of ${plural(marks, 'mark', 'marks')}` };
}

/** Issue refused: lines of this indent wait for Puja. */
export function waitText(indentNo: string, requestIds: number[], what: string, reasons: string): string {
  return `${indentNo}: ${what} from stock wait for Puja (request ${requestIds.map((r) => `#${r}`).join(', ')}${reasons ? `: ${reasons}` : ''}). The indent is issued after she decides.`;
}

/** Issue refused: stock the draft counted is no longer free. */
export function goneText(indentNo: string, reasons: string[]): string {
  return `${indentNo}: stock the draft counted is no longer free (${reasons.slice(0, 4).join('; ')}${reasons.length > 4 ? ' …' : ''}). Nothing was moved – generate the indent again.`;
}

/** Proposed lines not yet covered by approved allocations of this indent (same source + mark + cut length, by pcs). */
export function notYetAllocated<L extends Pick<MatchedAlloc, 'sourceKind' | 'sourceId' | 'markNo' | 'cutLengthMm' | 'pcs'>>(
  proposed: L[],
  approved: { sourceKind: string; sourceId: number; markNo: string; cutLengthMm: number; pcs: number }[],
): L[] {
  const key = (x: { sourceKind: string; sourceId: number; markNo: string; cutLengthMm: number }) => `${sourceKey(x.sourceKind, x.sourceId)}|${markKey(x.markNo)}|${x.cutLengthMm}`;
  const done = new Map<string, number>();
  for (const a of approved) done.set(key(a), (done.get(key(a)) ?? 0) + a.pcs);
  const out: L[] = [];
  for (const p of proposed) {
    const k = key(p);
    const d = done.get(k) ?? 0;
    const used = Math.min(d, p.pcs);
    done.set(k, d - used);
    if (p.pcs - used > 0) out.push(used ? { ...p, pcs: p.pcs - used } : p);
  }
  return out;
}

// ------------------------------------------------------------------ production cards

/** Marker in the daily plan note of a met-from-stock plan (one draft plan per order and plan date). */
export const mfsMarker = (orderId: number) => `[MFS o=${orderId}]`;
export function parseMfsMarker(note: string | null | undefined): number | null {
  const m = /\[MFS o=(\d+)\]/.exec(note ?? '');
  return m ? Number(m[1]) : null;
}

export interface BarSourceIn {
  sectionKey: string;
  lengthMm: number;
  bars: number;
  /** "Store row #12 (IND-5-STOCK)" / "Received lot – …" */
  source: string;
}
export interface BarGroupOut {
  sectionKey: string;
  lengthMm: number;
  /** Bars given to the order (all its rows / lots of this section + length). */
  given: number;
  /** Bars to plan now = given − bars on the order's open met-from-stock plans, never above what the plant still has free. */
  bars: number;
  sources: string[];
  /** Why fewer bars than given (null = none). */
  note: string | null;
}

/**
 * The order's allocated bars per section + length, less the bars already on its open met-from-stock plans, capped at the
 * bars still available in the plant for that section + length (barStock: in plant − on every open plan). Longest first.
 */
export function mfsBarGroups(src: BarSourceIn[], onMyPlans: Map<string, number>, available: Map<string, number>): BarGroupOut[] {
  const m = new Map<string, BarGroupOut>();
  for (const s of src) {
    if (!(s.bars > 0)) continue;
    const k = `${s.sectionKey}|${s.lengthMm}`;
    const g = m.get(k) ?? { sectionKey: s.sectionKey, lengthMm: s.lengthMm, given: 0, bars: 0, sources: [], note: null };
    g.given += s.bars;
    if (!g.sources.includes(s.source)) g.sources.push(s.source);
    m.set(k, g);
  }
  for (const [k, g] of m) {
    const mine = onMyPlans.get(k) ?? 0;
    const avail = available.get(k) ?? 0;
    const left = Math.max(0, g.given - mine);
    g.bars = Math.min(left, avail);
    const notes: string[] = [];
    if (mine > 0) notes.push(`${mine} bar(s) already on this order's met-from-stock plans`);
    if (avail < left) notes.push(`only ${avail} bar(s) of this size free in the plant (others on open plans / cut)`);
    g.note = notes.length ? notes.join('; ') : null;
  }
  return [...m.values()].sort((a, b) => a.sectionKey.localeCompare(b.sectionKey) || b.lengthMm - a.lengthMm);
}

export interface CardGateIn {
  cardNo: string;
  validated: boolean;
  /** Card operations without a machine ("Cutting", …). */
  noMachine: string[];
  /** Items without an approved drawing (mark + drawing no.); ignored when the card has the Admin override. */
  drawingGaps: string[];
  drawingOverride: boolean;
  /** Marks whose drawing lost its validation (reason per mark). */
  markHolds: string[];
}

/** Gate reasons of one card (empty = it may be released). Never overridden here. */
export function cardGates(c: CardGateIn): string[] {
  const out: string[] = [];
  if (!c.validated) out.push('waiting for Satya’s card validation');
  if (c.noMachine.length) out.push(`machine to choose: ${c.noMachine.join(', ')}`);
  if (c.drawingGaps.length && !c.drawingOverride) out.push(`approved drawing not available: ${c.drawingGaps.slice(0, 3).join(', ')}${c.drawingGaps.length > 3 ? ' …' : ''} (upload the sheet, or an Admin overrides the card)`);
  if (c.markHolds.length) out.push(`drawing not validated: ${c.markHolds.slice(0, 3).join('; ')}${c.markHolds.length > 3 ? ' …' : ''}`);
  return out;
}

/** A plan is released only when no card has a gate. */
export function releaseState(cards: CardGateIn[]): { release: boolean; held: { cardNo: string; reasons: string[] }[] } {
  const held = cards.map((c) => ({ cardNo: c.cardNo, reasons: cardGates(c) })).filter((h) => h.reasons.length);
  return { release: cards.length > 0 && !held.length, held };
}
