// Split an RM indent line so only N bars of it are "From stock" (Puja 08-12-2026 brief PART F: "Stock 'Assign to
// order': allow assigning a part of a bar line and splitting an indent line so only N bars of a line are set 'From
// stock'"; backlog 3.10). Pure (tests/indentSplit.test.ts). The split itself is applied only when Puja approves the
// stock-assign request that carries it (never auto-approved).
//
// Arithmetic: the line's bars = kept bars + bars from stock (never negative, never more than the line); the weight is
// shared per bar (wt_kg is bar kg × (bars + buffer)), the kept line keeps its buffer, the stock part has none; the
// stock row must be the same section and the SAME bar length (Puja: stock only replaces an indent line of the same
// bar length).

export interface SplitLineIn {
  bars: number;
  bufferBars: number;
  wtKg: number | null;
  /** "Ordered to" of the line: NOT_ORDERED | SUPPLIER | STOCK | QUOTE_AWAITED | LOCAL_PURCHASE | HELD. */
  orderedToKind: string;
  orderedToName?: string | null;
  orderRef?: string | null;
  /** Ordered bars typed on the line (null = bars + buffer). */
  orderedBars?: number | null;
  /** Indent status: lines of a cancelled indent are locked. */
  indentStatus?: string;
}

export interface SplitPart {
  bars: number;
  bufferBars: number;
  wtKg: number | null;
  orderedBars: number | null;
}

export interface SplitResult {
  /** All bars of the line come from stock: the line itself is set From stock (no new line). */
  whole: boolean;
  /** The line as it stays (to order). Whole = the line itself, set From stock. */
  keep: SplitPart;
  /** The new line set "From stock" (whole = same as keep). */
  stock: SplitPart;
}

/** Kinds that can still be split: not on a PO / local purchase, not already from stock. */
export const SPLITTABLE_KINDS = ['NOT_ORDERED', 'QUOTE_AWAITED', 'HELD'] as const;

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Why the line cannot give N bars to stock (null = it can). */
export function splitProblem(l: SplitLineIn, n: number): string | null {
  if (l.indentStatus === 'CANCELLED') return 'The indent is cancelled.';
  if (!Number.isInteger(l.bars) || l.bars <= 0) return 'The line has no bars.';
  if (!Number.isInteger(n) || n <= 0) return 'Bars from stock must be a whole number above 0.';
  if (n > l.bars) return `Bars from stock must be 1 to ${l.bars} (the line has ${l.bars} bar(s)).`;
  if (l.orderedToKind === 'STOCK') return 'The line is already From stock.';
  if (!(SPLITTABLE_KINDS as readonly string[]).includes(l.orderedToKind))
    return `The line is already ordered${l.orderedToName ? ` to ${l.orderedToName}` : ''}${l.orderRef ? ` (PO ${l.orderRef})` : ''} – amend that PO first; a line on a PO is never split here.`;
  return null;
}

/** Puja 11-12-2026: "indents not issued, still in Draft, are not to be offered / proposed against stock". */
export const ISSUE_FIRST = 'Issue the indent first – a Draft indent is not offered / proposed against store stock.';

/**
 * Why N bars of the line cannot be ASKED from store stock now (null = they can): a Draft indent never (issue it
 * first), else splitProblem. A request raised before this rule is still applied on Puja's approval (splitProblem only).
 */
export function splitRequestProblem(l: SplitLineIn, n: number): string | null {
  if (String(l.indentStatus ?? '').trim().toUpperCase() === 'DRAFT') return ISSUE_FIRST;
  return splitProblem(l, n);
}

/** The two parts of the line; throws the plain reason when it cannot be split. */
export function splitIndentLine(l: SplitLineIn, n: number): SplitResult {
  const p = splitProblem(l, n);
  if (p) throw new Error(p);
  const buffer = Math.max(0, Math.floor(l.bufferBars || 0));
  if (n === l.bars) {
    // Whole line from stock: same line, the bars actually taken from stock are its ordered bars.
    const part: SplitPart = { bars: l.bars, bufferBars: buffer, wtKg: l.wtKg, orderedBars: n };
    return { whole: true, keep: part, stock: part };
  }
  const perBar = l.wtKg == null ? null : l.wtKg / (l.bars + buffer);
  const stockWt = perBar == null ? null : r3(perBar * n);
  const keepWt = l.wtKg == null || stockWt == null ? null : r3(l.wtKg - stockWt);
  // A typed "ordered bars" (quote awaited) comes down by the bars taken from stock, never below 0.
  const keepOrdered = l.orderedBars == null ? null : Math.max(0, l.orderedBars - n);
  return {
    whole: false,
    keep: { bars: l.bars - n, bufferBars: buffer, wtKg: keepWt, orderedBars: keepOrdered },
    stock: { bars: n, bufferBars: 0, wtKg: stockWt, orderedBars: n },
  };
}

export interface StockRowIn {
  id: number;
  sectionKey: string;
  lengthMm: number;
  qty: number;
  active: boolean;
  reservedIndentNo: string | null;
  notToCut?: string | null;
  held?: boolean;
}

/** Why a store row cannot supply N bars of the line (null = it can). */
export function stockRowProblem(line: { sectionKey: string; barLengthMm: number }, row: StockRowIn, n: number): string | null {
  if (!row.active || row.qty <= 0) return `Stock row #${row.id} is no longer in the store.`;
  if (row.sectionKey.toUpperCase().replace(/\s+/g, '') !== line.sectionKey.toUpperCase().replace(/\s+/g, '')) return `Stock row #${row.id} is another section.`;
  if (row.lengthMm !== line.barLengthMm) return `Stock row #${row.id} is ${row.lengthMm} mm – stock replaces only an indent line of the same bar length (${line.barLengthMm} mm).`;
  if (row.reservedIndentNo) return `Stock row #${row.id} is already assigned (${row.reservedIndentNo}) – use Reassign on the stock page.`;
  if (row.notToCut) return `Stock row #${row.id} is marked "Not to be cut".`;
  if (row.held) return `Stock row #${row.id} is on hold (another request is pending).`;
  if (n > row.qty) return `Stock row #${row.id} has only ${row.qty} bar(s).`;
  return null;
}
