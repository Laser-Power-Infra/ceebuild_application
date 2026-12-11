// Stock first at indent creation (Puja 11-12-2026: "In the indent creation stage can we instead do one thing: first
// assign the offcuts and stock unassigned and then generate the indent?"). Pure part – tests/stockFirstIndent.test.ts;
// the data side is src/modules/rm/server/stockFirst.ts (preview + Generate).
//  - The open-stock match is the global one (src/lib/satya/openStock.ts – all live orders' needs, High > Normal > Low,
//    then due date, least leftover; never one order first); only the allocations that land on the order being indented
//    are taken, less those Puja already rejected for this order (never offered again from here).
//  - Rule 237 (Puja 11-12-2026: "indents not issued, still in Draft, … not to be offered / proposed against stock"): a
//    draft only SHOWS what would be met from stock – the order's share is netted off the draft and stored on it as
//    "proposed – allocated on issue"; nothing is allocated or requested for a draft (Admin or not). On Issue the proposed
//    lines are allocated by rule and planned for production (src/lib/rm/metFromStock.ts).
//  - A PENDING stock allocation of the order blocks Generate for everyone (Admin decides it on Approvals first).
import { markKey } from '@/lib/factory/readyParts';
import { proposalScrap } from '@/lib/production/stockPlanReduce';
import type { ReceivedBarRow } from './receivedBars';
import type { BalanceRow } from './alreadyCut';

export const STOCK_FIRST_REMARK = 'Stock first at indent creation (Puja 11-12-2026)';
/** Thrown by planOrderIndent when approved stock / pieces already cut cover every piece (no indent to make). */
export const ALL_FROM_STOCK = 'Every piece is covered from stock or already cut (approved allocations / received bars given to this order / cutting entries of the order): nothing to indent.';

export type StockSourceKind = 'FREE_BAR' | 'OFFCUT' | 'CUT_PIECE';

/** One allocation of the global match (subset of src/lib/satya/openStock.ts Allocation + its source label). */
export interface MatchedAlloc {
  orderId: number;
  bomPieceId: number;
  markNo: string;
  cutLengthMm: number;
  sourceKind: StockSourceKind;
  sourceId: number;
  sourceLengthMm: number;
  sectionKey: string;
  bars: number;
  pcs: number;
  kg: number | null;
  leftoverMm: number;
  sourceLabel?: string;
}

export interface RejectedAlloc {
  sourceKind: string;
  sourceId: number;
  markNo: string;
}

const rejKey = (kind: string, id: number, mark: string) => `${kind}|${id}|${markKey(mark)}`;

/**
 * The order's share of the global match. `dropped` = the same stock row + mark Puja already rejected for this order
 * (a request she rejected) – not offered again at indent creation, its pieces go on the indent.
 */
export function pickOrderAllocations<A extends MatchedAlloc>(all: A[], orderId: number, rejected: RejectedAlloc[] = []): { mine: A[]; dropped: A[] } {
  const no = new Set(rejected.map((r) => rejKey(r.sourceKind, r.sourceId, r.markNo)));
  const mine: A[] = [];
  const dropped: A[] = [];
  for (const a of all) {
    if (a.orderId !== orderId) continue;
    (no.has(rejKey(a.sourceKind, a.sourceId, a.markNo)) ? dropped : mine).push(a);
  }
  return { mine, dropped };
}

/** Business words for a stock source: "Store row #12 …" for store bars / offcuts; cut pieces / finished parts without their row id. */
export function sourceWords(kind: string, label: string | null | undefined, f: { sectionKey: string; lengthMm: number; sourceId: number }): string {
  const text = String(label ?? '').trim();
  if (kind === 'CUT_PIECE') {
    if (text) return text.replace(/\s*#\d+/, '').replace(/\s+/g, ' ').trim();
    return `Cut piece ${f.sectionKey} ${f.lengthMm} mm`;
  }
  if (text) return text.replace(/^Store #/, 'Store row #');
  return `Store row #${f.sourceId} ${f.sectionKey} ${f.lengthMm} mm${kind === 'OFFCUT' ? ' (offcut)' : ''}`;
}

export const kindWord = (kind: string, label?: string | null) =>
  kind === 'CUT_PIECE' ? (/^Finished part/i.test(String(label ?? '')) ? 'Finished part' : 'Cut piece') : kind === 'OFFCUT' ? 'Offcut' : 'Store bar';

export interface StockFirstRow {
  mark: string;
  cutLengthMm: number;
  pcs: number;
  kind: string;
  source: string;
  section: string;
  sourceLengthMm: number;
  /** Bars / offcuts taken (null for cut pieces – one piece each). */
  bars: number | null;
  kg: number | null;
  leftoverMm: number;
  scrapKg: number | null;
  scrapPct: number;
}

/** Preview rows: mark, cut, pcs, source, bars, leftover / scrap kg and % (the same scrap figure as STOCK_FIRST_1012). */
export function stockFirstRows(mine: MatchedAlloc[]): StockFirstRow[] {
  return mine.map((a) => {
    const sc = proposalScrap(a);
    return {
      mark: a.markNo,
      cutLengthMm: a.cutLengthMm,
      pcs: a.pcs,
      kind: kindWord(a.sourceKind, a.sourceLabel),
      source: sourceWords(a.sourceKind, a.sourceLabel, { sectionKey: a.sectionKey, lengthMm: a.sourceLengthMm, sourceId: a.sourceId }),
      section: a.sectionKey,
      sourceLengthMm: a.sourceLengthMm,
      bars: a.sourceKind === 'CUT_PIECE' ? null : a.bars,
      kg: a.kg,
      leftoverMm: sc.scrapMm,
      scrapKg: sc.scrapKg,
      scrapPct: sc.scrapPct,
    };
  });
}

/** pcs / distinct marks / kg of a set of allocations. */
export function stockFirstSummary(mine: Pick<MatchedAlloc, 'markNo' | 'pcs' | 'kg'>[]): { pcs: number; marks: number; kg: number } {
  return {
    pcs: mine.reduce((s, a) => s + a.pcs, 0),
    marks: new Set(mine.map((a) => markKey(a.markNo))).size,
    kg: Math.round(mine.reduce((s, a) => s + (a.kg ?? 0), 0)),
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const sentToPujaText = (pcs: number, marks: number) => `Sent to Puja: ${plural(pcs, 'pc', 'pcs')} of ${plural(marks, 'mark', 'marks')} from stock. Generate the indent after she decides.`;

export interface PendingAlloc {
  requestId: number | null;
  markNo: string;
  pcs: number;
}

/**
 * Generate refused while the order has a PENDING stock allocation (its pieces may come from stock). Not Admin = wait for
 * Puja; Admin = decide it on Approvals first. null = not blocked.
 */
export function pendingStockBlock(pending: PendingAlloc[], isAdmin: boolean): string | null {
  if (!pending.length) return null;
  const reqs = [...new Set(pending.map((p) => p.requestId).filter((x): x is number => !!x))];
  const s = stockFirstSummary(pending.map((p) => ({ markNo: p.markNo, pcs: p.pcs, kg: null })));
  const what = `${plural(s.pcs, 'pc', 'pcs')} of ${plural(s.marks, 'mark', 'marks')}`;
  const ref = reqs.length ? `request ${reqs.map((r) => `#${r}`).join(', ')}` : 'a request';
  return isAdmin
    ? `Stock for this order is waiting on Approvals (${ref}: ${what} from stock). Approve or reject it there first, then generate the indent.`
    : `Stock for this order is waiting for Puja (${ref}: ${what} from stock). Generate the indent after she decides.`;
}

export type StockFirstStep = 'BLOCKED' | 'GENERATE' | 'GENERATE_STOCK_ON_ISSUE';

/**
 * What the Generate click does: blocked by a pending allocation, plain generate (nothing in stock), or a draft that nets
 * the stock the order would get – allocated (by rule) and planned only when the indent is issued (rule 237), for everyone.
 */
export function stockFirstStep(o: { pending: number; matched: number; isAdmin?: boolean }): StockFirstStep {
  if (o.pending > 0) return 'BLOCKED';
  return o.matched > 0 ? 'GENERATE_STOCK_ON_ISSUE' : 'GENERATE';
}

/** Store bars a proposed allocation takes, per store row (cut pieces are not store rows). */
export function storeBarsTaken(mine: Pick<MatchedAlloc, 'sourceKind' | 'sourceId' | 'bars'>[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const a of mine) if (a.sourceKind !== 'CUT_PIECE' && a.bars > 0) m.set(a.sourceId, (m.get(a.sourceId) ?? 0) + a.bars);
  return m;
}

const STORE_TAG = /store#(\d+)/;

/** Planner lots less the bars a proposed allocation takes from the same store row (note carries store#id); empty lots dropped. */
export function lotsLessTaken<L extends { nos: number; note?: string | null }>(lots: L[], taken: Map<number, number>): L[] {
  if (!taken.size) return lots;
  const left = new Map(taken);
  const out: L[] = [];
  for (const l of lots) {
    const id = Number(STORE_TAG.exec(String(l.note ?? ''))?.[1]);
    const t = id ? (left.get(id) ?? 0) : 0;
    const used = Math.min(t, l.nos);
    if (used > 0) left.set(id, t - used);
    if (l.nos - used > 0) out.push(used ? { ...l, nos: l.nos - used } : l);
  }
  return out;
}

/** Store bars / offcuts the indent planner uses (plan.stock), in business words: store row, section, length, bars, pieces. */
export function storeBarRows(uses: { sectionKey: string; sectionLabel?: string | null; lengthMm: number; note?: string | null; assigned?: boolean; pieces: number; barsUsed: number }[]): { source: string; section: string; lengthMm: number; bars: number; pieces: number; assigned: boolean }[] {
  return uses
    .filter((u) => u.barsUsed > 0)
    .map((u) => {
      const id = STORE_TAG.exec(String(u.note ?? ''))?.[1];
      const offcut = /\(offcuts\)/.test(String(u.note ?? ''));
      return {
        source: `${id ? `Store row #${id}` : 'Store'} ${u.sectionLabel || u.sectionKey} ${u.lengthMm} mm${offcut ? ' (offcut)' : ''}`,
        section: u.sectionLabel || u.sectionKey,
        lengthMm: u.lengthMm,
        bars: u.barsUsed,
        pieces: u.pieces,
        assigned: !!u.assigned || /\(assigned\)/.test(String(u.note ?? '')),
      };
    });
}

/** "From stock" lines of the indent with their source, for the plan warning and the Excel OFFCUT USED sheet. */
export function fromStockText(rows: { markNo: string; lengthMm: number; pcs: number; source?: string | null }[]): string {
  return rows.map((n) => `${n.markNo} ${n.lengthMm} mm × ${n.pcs}${n.source ? ` (${n.source})` : ''}`).join(', ');
}

// ---------------------------------------------------------------- views (Generate RM indent window)

export interface StockFirstAllocView {
  requestId: number | null;
  mark: string;
  cutLengthMm: number;
  pcs: number;
  kind: string;
  source: string;
}

export interface StockFirstPreview {
  poNumber: string;
  isAdmin: boolean;
  step: StockFirstStep;
  /** Generate refused (pending allocation) – the reason. */
  block: string | null;
  proposed: StockFirstRow[];
  summary: { pcs: number; marks: number; kg: number };
  /** Matched again but Puja rejected the same stock for this order before – not offered again. */
  notOffered: StockFirstRow[];
  pending: StockFirstAllocView[];
  approved: StockFirstAllocView[];
  /** Store bars / offcuts the indent planner will still use (assigned bars first, free ones at >= min yield). */
  storeBars: { source: string; section: string; lengthMm: number; bars: number; pieces: number; assigned: boolean }[];
  /** Received bars given to this order by the lot allocation (src/lib/rm/receivedBars.ts), netted before planning. */
  receivedBars: ReceivedBarRow[];
  /** The indent after the stock (bars incl. buffer, MT); null when it cannot be planned. */
  indentAfter: { bars: number; mt: number } | null;
  /** Line-wise (section + cut length): required = from stock + already cut + to buy (Puja 11-12-2026); null = not planned. */
  balance: BalanceRow[] | null;
  planNote: string | null;
  issuedIndent: string | null;
  minYieldPct: number;
  /** The order's BOM is not validated: the draft is planned on the draft BOM – not issuable (Puja 11-12-2026). */
  bomDraft?: boolean;
}

export interface StockFirstResult {
  indent: { id: number; indentNo: string } | null;
  requestId: number | null;
  /** What happened, in business words (shown on the indent tab). */
  message: string;
  tone: 'green' | 'amber';
}
