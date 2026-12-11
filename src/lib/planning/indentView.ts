// Indent views (GM Puja Agarwal, 28-11-2026 review with MD): section-wise length summary, item-wise
// split, old stock used, "Ordered to" per indent line, receipt-vs-order matching and the supplier
// length rule (Aanchal: 100 mm steps, max 7 m bars). Pure functions: no I/O, lengths in mm.

import type { BarPattern, IndentLine, IndentPlan, LineType, SectionInfo, StockUse } from './cutting';
import { pieceBalance, type AlreadyCutLine, type BalanceRow } from '@/lib/rm/alreadyCut';

/** Bars longer than this are "full length" (Aanchal's lorry limit: 7 m). */
export const FULL_LENGTH_MM = 7000;

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;
const kgOf = (lengthMm: number, kgPerM: number) => (lengthMm / 1000) * kgPerM;

// ------------------------------------------------------------- Ordered to

export const ORDERED_TO_KINDS = ['NOT_ORDERED', 'SUPPLIER', 'STOCK', 'QUOTE_AWAITED', 'LOCAL_PURCHASE', 'HELD'] as const;
export type OrderedToKind = (typeof ORDERED_TO_KINDS)[number];
export const ORDERED_TO_KIND_LABEL: Record<OrderedToKind, string> = {
  NOT_ORDERED: 'Not yet ordered',
  SUPPLIER: 'Ordered to supplier',
  STOCK: 'From stock',
  QUOTE_AWAITED: 'Quote awaited',
  LOCAL_PURCHASE: 'Local purchase',
  // Rev 4 §5 purchase split: a section below 2 MT waits until its cumulative requirement crosses 2 MT.
  HELD: 'Held – below 2 MT',
};

export interface OrderedTo {
  kind: OrderedToKind;
  /** Supplier (SUPPLIER / QUOTE_AWAITED) or purchaser (LOCAL_PURCHASE, e.g. Avirup). */
  name: string | null;
  ref: string | null;
  /** yyyy-mm-dd */
  date: string | null;
  /** Rs/kg excl. GST; null = not known (e.g. rate awaited) or hidden. */
  rate: number | null;
  /** Ordered bars; null = the line's bars + buffer. */
  bars: number | null;
  /** Indent revision ordered against, e.g. "Rev 7". */
  rev: string | null;
  /** e.g. "awaiting confirmation", "rate awaited". */
  note: string | null;
}

export const NOT_ORDERED: OrderedTo = { kind: 'NOT_ORDERED', name: null, ref: null, date: null, rate: null, bars: null, rev: null, note: null };

const dmy = (ymd: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : ymd;
};

/**
 * Label as Puja writes it: "Ordered to Aanchal (Rev 7, 28-11-2026, awaiting confirmation)",
 * "Local purchase – Avirup (rate awaited)", "Quote awaited – Aanchal", "From stock", "Not yet ordered".
 */
export function orderedToLabel(o: OrderedTo): string {
  const paren = (parts: (string | null)[]) => {
    const p = parts.filter((x): x is string => !!x && !!x.trim());
    return p.length ? ` (${p.join(', ')})` : '';
  };
  const name = o.name?.trim() || null;
  switch (o.kind) {
    case 'SUPPLIER': {
      // Only routed by rule (no PO placed): it is still to buy, never "Ordered to" (Minmoy 11-12-2026).
      const q = /^routed by rule – quote (\S+), PO to be placed$/.exec(o.note?.trim() ?? '');
      if (q) return `To buy – ${name ?? 'supplier'} (PO not placed yet; rate from quote ${q[1]})`;
      return `Ordered to ${name ?? 'supplier'}${paren([o.rev, o.date ? dmy(o.date) : null, o.note])}`;
    }
    case 'LOCAL_PURCHASE':
      return `Local purchase${name ? ` – ${name}` : ''}${paren([o.note])}`;
    case 'QUOTE_AWAITED':
      return `Quote awaited${name ? ` – ${name}` : ''}${paren([o.note])}`;
    case 'STOCK':
      return `From stock${paren([o.note])}`;
    case 'HELD':
      return `Held – below 2 MT${paren([o.note])}`;
    default:
      return 'Not yet ordered';
  }
}

/** Supplier / channel used for grouping and the "Supplier" filter. */
export function supplierOf(o: OrderedTo): string {
  if (o.kind === 'STOCK') return 'Old stock';
  if (o.kind === 'NOT_ORDERED') return 'Not yet ordered';
  if (o.kind === 'HELD') return 'Held – below 2 MT';
  if (o.kind === 'LOCAL_PURCHASE') return `Local purchase${o.name ? ` – ${o.name}` : ''}`;
  return o.name?.trim() || 'Supplier not named';
}

export const ORDER_STATUSES = ['NOT_ORDERED', 'ORDERED', 'PARTLY_RECEIVED', 'RECEIVED', 'FROM_STOCK', 'ALREADY_CUT'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  NOT_ORDERED: 'Not ordered',
  ORDERED: 'Ordered',
  PARTLY_RECEIVED: 'Partly received',
  RECEIVED: 'Received',
  FROM_STOCK: 'From stock',
  // Puja 11-12-2026: pieces already cut for the order, netted off the indent (src/lib/rm/alreadyCut.ts).
  ALREADY_CUT: 'Already cut',
};

/** Not ordered -> Ordered -> Partly received -> Received (received vs ordered bars). */
export function orderStatus(kind: OrderedToKind, orderedBars: number, receivedBars: number): OrderStatus {
  if (kind === 'STOCK') return 'FROM_STOCK';
  if (kind === 'NOT_ORDERED' || kind === 'QUOTE_AWAITED' || kind === 'HELD') return receivedBars > 0 ? 'PARTLY_RECEIVED' : 'NOT_ORDERED';
  if (receivedBars <= 0) return 'ORDERED';
  return receivedBars >= orderedBars ? 'RECEIVED' : 'PARTLY_RECEIVED';
}

// ------------------------------------------------------------- receipt vs supplier order

export interface MatchLine {
  id: number;
  sectionKey: string;
  barLengthMm: number;
  orderedBars: number;
  kind: OrderedToKind;
  supplier: string | null;
}

export interface MatchLot {
  id: number;
  sectionKey: string;
  orderedLengthMm: number;
  nos: number;
  wtKg: number | null;
  supplier: string | null;
  decision: string;
}

export type SupplyFlag = 'OK' | 'SHORT' | 'EXCESS' | 'NOT_ON_INDENT';

export interface LineReceipt {
  receivedBars: number;
  receivedKg: number;
  lotIds: number[];
  /** received - ordered (negative = still short). */
  diffBars: number;
  flag: SupplyFlag;
}

export interface LotMatch {
  lineIds: number[];
  /** Flag of the line(s) the lot was booked against. */
  flag: SupplyFlag;
  message: string;
}

const norm = (s: string | null | undefined) =>
  String(s ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
/** "Aanchal" matches "Aanchal Ispat Limited" (first word of either). */
export function sameSupplier(a: string | null, b: string | null): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  return x === y || x.split(' ')[0] === y.split(' ')[0];
}

/**
 * Book each received lot (not rejected) against the indent lines of the same section and ordered
 * length, lines of the receipt's supplier first, filling each line up to its ordered bars; what is
 * left goes on the last matching line (excess). Lots with no such line: "not on the indent".
 */
export function matchReceipts(lines: MatchLine[], lots: MatchLot[]): { byLine: Map<number, LineReceipt>; byLot: Map<number, LotMatch> } {
  const byLine = new Map<number, LineReceipt>();
  for (const l of lines) byLine.set(l.id, { receivedBars: 0, receivedKg: 0, lotIds: [], diffBars: -l.orderedBars, flag: 'OK' });
  const lotLines = new Map<number, number[]>();
  const orderable = lines.filter((l) => l.kind !== 'STOCK');
  for (const lot of [...lots].sort((a, b) => a.id - b.id)) {
    if (lot.decision === 'REJECTED') continue;
    const cands = orderable
      .filter((l) => l.sectionKey === lot.sectionKey && l.barLengthMm === lot.orderedLengthMm)
      .sort((a, b) => Number(sameSupplier(b.supplier, lot.supplier)) - Number(sameSupplier(a.supplier, lot.supplier)) || a.id - b.id);
    if (!cands.length) continue;
    let left = lot.nos;
    const used: number[] = [];
    for (const c of cands) {
      if (left <= 0) break;
      const rec = byLine.get(c.id)!;
      const room = Math.max(0, c.orderedBars - rec.receivedBars);
      const take = Math.min(room, left);
      if (take > 0) {
        rec.receivedBars += take;
        rec.receivedKg += lot.wtKg !== null ? (lot.wtKg * take) / lot.nos : 0;
        left -= take;
        used.push(c.id);
      }
    }
    if (left > 0) {
      const last = cands[cands.length - 1];
      const rec = byLine.get(last.id)!;
      rec.receivedBars += left;
      rec.receivedKg += lot.wtKg !== null ? (lot.wtKg * left) / lot.nos : 0;
      used.push(last.id);
    }
    for (const id of new Set(used)) byLine.get(id)!.lotIds.push(lot.id);
    lotLines.set(lot.id, [...new Set(used)]);
  }
  for (const l of lines) {
    const rec = byLine.get(l.id)!;
    rec.receivedKg = r3(rec.receivedKg);
    rec.diffBars = rec.receivedBars - l.orderedBars;
    rec.flag = rec.receivedBars === 0 ? 'OK' : rec.diffBars > 0 ? 'EXCESS' : rec.diffBars < 0 ? 'SHORT' : 'OK';
  }
  const byLot = new Map<number, LotMatch>();
  for (const lot of lots) {
    if (lot.decision === 'REJECTED') {
      byLot.set(lot.id, { lineIds: [], flag: 'OK', message: 'Rejected lot: not counted against the order' });
      continue;
    }
    const ids = lotLines.get(lot.id) ?? [];
    if (!ids.length) {
      byLot.set(lot.id, { lineIds: [], flag: 'NOT_ON_INDENT', message: `No indent line for ${lot.sectionKey} ${lot.orderedLengthMm} mm` });
      continue;
    }
    const recs = ids.map((id) => byLine.get(id)!);
    const flag: SupplyFlag = recs.some((r) => r.flag === 'EXCESS') ? 'EXCESS' : recs.some((r) => r.flag === 'SHORT') ? 'SHORT' : 'OK';
    const ordered = ids.reduce((a, id) => a + (lines.find((l) => l.id === id)?.orderedBars ?? 0), 0);
    const received = recs.reduce((a, r) => a + r.receivedBars, 0);
    const message =
      flag === 'EXCESS'
        ? `Excess: ${received} received vs ${ordered} ordered (+${received - ordered})`
        : flag === 'SHORT'
          ? `Short so far: ${received} received vs ${ordered} ordered (${ordered - received} to come)`
          : `Complete: ${received} of ${ordered} ordered`;
    byLot.set(lot.id, { lineIds: ids, flag, message });
  }
  return { byLine, byLot };
}

// ------------------------------------------------------------- supplier length rule

export interface SupplierRule {
  /** Custom lengths only in steps of this (mm); 0 = off. */
  stepMm: number;
  /** Longest bar delivered (mm); 0 = off. */
  maxBarMm: number;
}

export interface SupplierLength {
  /** Length to order from the supplier. */
  lengthMm: number;
  extraMm: number;
  /** A bar (not a single full-length member) longer than the max bar: re-plan it shorter. */
  overMax: boolean;
  /**
   * Puja 30-11: a member longer than the max bar (7 m) is ordered as ONE full-length bar of its
   * rounded length (no joints). Allowed, flagged "Full length > 7 m – single piece".
   */
  fullLength: boolean;
}

/** Flag text of a full-length single-piece line. */
export const fullLengthFlag = (maxBarMm: number) => `Full length > ${maxBarMm / 1000} m – single piece`;

/**
 * Custom and over-length bars round UP to the supplier step (no own cutting margin: the supplier
 * gives +20 to +30 mm). A one-piece over-length bar above the max is a full-length member (allowed,
 * flagged); any other bar above the max is overMax.
 */
export function supplierLength(barLengthMm: number, lineType: LineType, rule: SupplierRule): SupplierLength {
  const rounds = rule.stepMm > 0 && (lineType === 'CUSTOM' || lineType === 'OVERLENGTH');
  const lengthMm = rounds ? Math.ceil(barLengthMm / rule.stepMm) * rule.stepMm : barLengthMm;
  const over = rule.maxBarMm > 0 && lengthMm > rule.maxBarMm;
  const fullLength = over && lineType === 'OVERLENGTH';
  return { lengthMm, extraMm: lengthMm - barLengthMm, overMax: over && !fullLength, fullLength };
}

/**
 * Sections' longest custom bar capped at the supplier's max bar, so custom (multi-piece) bars are
 * never planned longer than it; with the max a multiple of the step, rounding keeps them <= max.
 */
export function capSectionsToMaxBar<T extends { maxBarMm?: number | null }>(sections: Record<string, T>, maxCustomMm: number, rule: SupplierRule): Record<string, T> {
  if (!(rule.maxBarMm > 0)) return sections;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(sections)) out[k] = { ...v, maxBarMm: Math.min(v.maxBarMm ?? maxCustomMm, rule.maxBarMm) };
  return out;
}

/**
 * A new indent under the supplier rule: custom / over-length bars ordered at the rounded length
 * (extra goes to the offcut), weights and totals recomputed, a warning per line above the max bar.
 */
export function applySupplierRule(plan: IndentPlan, rule: SupplierRule, sections: Record<string, SectionInfo>): IndentPlan {
  if (!(rule.stepMm > 0) && !(rule.maxBarMm > 0)) return plan;
  const warnings = [...plan.warnings];
  const lines: IndentLine[] = plan.lines.map((l) => {
    const s = supplierLength(l.barLengthMm, l.lineType, rule);
    if (s.fullLength) warnings.push(`${l.sectionLabel} ${s.lengthMm} mm × ${l.bars + l.bufferBars} bars (mark ${l.forMark ?? '–'}): ${fullLengthFlag(rule.maxBarMm)}, no joints.`);
    else if (s.overMax) warnings.push(`${l.sectionLabel} ${s.lengthMm} mm × ${l.bars + l.bufferBars} bars is longer than the ${rule.maxBarMm} mm max bar: re-plan with shorter bars.`);
    if (!s.extraMm) return l;
    return { ...l, barLengthMm: s.lengthMm, wtKg: r3(kgOf(s.lengthMm, l.kgPerM) * (l.bars + l.bufferBars)) };
  });
  const patterns: BarPattern[] = plan.patterns.map((p) => {
    const s = supplierLength(p.barLengthMm, p.lineType, rule);
    return s.extraMm ? { ...p, barLengthMm: s.lengthMm, offcutMm: p.offcutMm + s.extraMm } : p;
  });
  if (rule.stepMm > 0 && lines.some((l, i) => l.barLengthMm !== plan.lines[i].barLengthMm)) {
    warnings.push(`Custom bar lengths rounded up to the supplier's ${rule.stepMm} mm step; the extra is offcut.`);
  }
  const sectionsOut = plan.sections.map((sec) => {
    const kgm = sections[sec.sectionKey]?.kgPerM ?? 0;
    const sl = lines.filter((l) => l.sectionKey === sec.sectionKey);
    const barWt = sl.reduce((a, l) => a + kgOf(l.barLengthMm, kgm) * l.bars, 0);
    return {
      ...sec,
      wtKg: r3(sl.reduce((a, l) => a + l.wtKg, 0)),
      barWtKg: r3(barWt),
      scrapKg: r3(barWt - sec.netKg),
      yieldPct: barWt > 0 ? r1((sec.netKg / barWt) * 100) : 0,
    };
  });
  const t = sectionsOut.reduce((a, s) => ({ wtKg: a.wtKg + s.wtKg, barWtKg: a.barWtKg + s.barWtKg, netKg: a.netKg + s.netKg }), { wtKg: 0, barWtKg: 0, netKg: 0 });
  return {
    ...plan,
    lines,
    patterns,
    sections: sectionsOut,
    totals: { ...plan.totals, wtKg: r3(t.wtKg), barWtKg: r3(t.barWtKg), scrapKg: r3(t.barWtKg - t.netKg), yieldPct: t.barWtKg > 0 ? r1((t.netKg / t.barWtKg) * 100) : 0 },
    warnings,
  };
}

// ------------------------------------------------------------- section-wise / item-wise summary

export const LENGTH_TYPES = ['CUSTOM', 'STANDARD_6M', 'STANDARD_12M', 'STANDARD', 'FULL_LENGTH', 'STORE_STOCK', 'OFFCUT', 'RECEIVED', 'ALLOCATED', 'ALREADY_CUT'] as const;
export type LengthType = (typeof LENGTH_TYPES)[number];
export const LENGTH_TYPE_LABEL: Record<LengthType, string> = {
  CUSTOM: 'Custom cut length',
  STANDARD_6M: 'Standard 6 m',
  STANDARD_12M: 'Standard 12 m',
  STANDARD: 'Standard length',
  FULL_LENGTH: 'Full length (> max bar) – single piece',
  STORE_STOCK: 'Store stock length',
  OFFCUT: 'Offcut',
  // Puja 11-12-2026 (every indent line, met from stock too): stock netted off before the planner.
  RECEIVED: 'Received bars (given to the order)',
  ALLOCATED: 'Approved stock allocation (pieces)',
  // Puja 11-12-2026 (OZ26D08-001): pieces cut for the order already (cutting entries), netted off before the planner.
  ALREADY_CUT: 'Already cut (pieces)',
};

export function lengthTypeOf(lineType: LineType, barLengthMm: number, stockKind?: 'FULL' | 'OFFCUT', fullLengthMm = FULL_LENGTH_MM): LengthType {
  if (lineType === 'STOCK') return stockKind === 'FULL' ? 'STORE_STOCK' : 'OFFCUT';
  if (barLengthMm > (fullLengthMm > 0 ? fullLengthMm : FULL_LENGTH_MM)) return 'FULL_LENGTH';
  if (lineType === 'STANDARD') return barLengthMm === 6000 ? 'STANDARD_6M' : barLengthMm === 12000 ? 'STANDARD_12M' : 'STANDARD';
  return 'CUSTOM';
}

/** Item (drawing) of a BOM mark: "EPC-PD-2023-HT-022/911" -> "EPC-PD-2023-HT-022". */
export function itemOfMark(mark: string): string {
  const i = mark.lastIndexOf('/');
  return i > 0 ? mark.slice(0, i).trim() : mark;
}

export interface SummaryLine extends IndentLine {
  id: number;
  ordered: OrderedTo;
  receivedBars: number;
}

/** Indent line label of store bars assigned to the order by Puja (IND-<order>-STOCK, Puja 09-12-2026). */
export const STOCK_ASSIGNED_LABEL = 'From stock (assigned)';

export interface SummaryStock extends StockUse {
  /** rm_store_stock id (from the store#id tag). */
  stockId: number | null;
  kind: 'FULL' | 'OFFCUT';
}

/** Pieces netted off the indent as approved stock allocations (stored plan `fromStock`). */
export interface SummaryFromStock {
  markNo: string;
  /** Cut (piece) length, mm. */
  lengthMm: number;
  pcs: number;
  sectionKey: string | null;
  /** Business words of the source, e.g. "Store row #12 FL50X6 2400 mm (offcut)". */
  source: string | null;
}

/** Received bars given to the order by the lot allocation and the pieces nested on them (stored plan `received`). */
export interface SummaryReceived {
  lotId: number;
  source: string;
  sectionKey: string;
  sectionLabel: string;
  lengthMm: number;
  bars: number;
  barsUsed: number;
  pieces: { markNo: string; lengthMm: number; pcs: number }[];
}

export interface SummaryInput {
  order: { orderId: number; poNumber: string; client: string | null };
  lines: SummaryLine[];
  patterns: BarPattern[];
  stock: SummaryStock[];
  sections: Record<string, { kgPerM: number }>;
  rule: SupplierRule;
  /** Puja 11-12-2026: approved stock allocations and received bars netted off the indent count as "from stock" too. */
  fromStock?: SummaryFromStock[];
  received?: SummaryReceived[];
  /** Pieces already cut for the order, netted off before the planner (stored plan `alreadyCut`, Puja 11-12-2026). */
  alreadyCut?: AlreadyCutLine[];
}

/** Kind of stock behind a "from stock" row: store row (bars / offcuts), received lot, approved allocation (pieces). */
export type StockRefKind = 'STORE' | 'RECEIVED' | 'ALLOCATED';

/** One stock lot used against the order (shown on the RM indent register with who / when assigned). */
export interface StockRef {
  kind: StockRefKind;
  /** Business words: "Store row #23", "Received lot – Aanchal 04-12-2026, …", the allocation's source. */
  ref: string;
  /** rm_store_stock id (STORE), null when not known. */
  stockId: number | null;
  /** rm_receipt_lots id (RECEIVED). */
  lotId: number | null;
  lengthMm: number;
  bars: number;
  pcs: number;
  kg: number;
  /** ALLOCATED / split line: the mark the pieces are for. */
  markNo: string | null;
  /** STORE: bars assigned to the order by Puja (IND-<order>-STOCK / line split) – an approved assign, not picked by the planner. */
  assigned: boolean;
}

/** Kg of an indent line met from stock: a line set "From stock" (approved stock assign, line split) – the rest is to buy. */
export function lineStockKg(l: { wtKg: number; ordered: { kind: OrderedToKind } }): number {
  return l.ordered.kind === 'STOCK' ? l.wtKg : 0;
}

const STOCK_ID_RE = /#(\d+)/;

/** Stock lot of a line set From stock: its ref ("Store row #12 (IND-26-STOCK)"), bars, pieces. */
export function splitLineRef(l: { barLengthMm: number; bars: number; bufferBars: number; piecesPerBar: number | null; wtKg: number; forMark: string | null; ordered: OrderedTo }): StockRef {
  const ref = l.ordered.ref?.trim() || 'From stock';
  const bars = orderedBarsOf(l);
  return { kind: 'STORE', ref, stockId: Number(STOCK_ID_RE.exec(ref)?.[1]) || null, lotId: null, lengthMm: l.barLengthMm, bars, pcs: l.piecesPerBar ? bars * l.piecesPerBar : 0, kg: r3(l.wtKg), markNo: l.forMark, assigned: true };
}

export interface MarkRef {
  orderLabel: string;
  markNo: string;
  item: string;
  pieceLengthMm: number;
  pcs: number;
}

export interface LengthRow {
  key: string;
  sectionKey: string;
  sectionLabel: string;
  barLengthMm: number;
  lengthType: LengthType;
  /** NEW = bars to buy, STOCK = from stock, CUT = pieces already cut for the order (Puja 11-12-2026). */
  source: 'NEW' | 'STOCK' | 'CUT';
  pcs: number;
  bars: number;
  kg: number;
  /** Of kg: met from stock (store / received / allocated rows, lines set From stock), already cut and to buy (Puja 11-12-2026). */
  stockKg: number;
  cutKg: number;
  buyKg: number;
  /** Stock lots behind the from-stock part. */
  stockRefs: StockRef[];
  /** Pieces per bar (one value) or the average (mixed nesting). */
  piecesPerBar: number | null;
  scrapKg: number;
  scrapPct: number;
  /** "Ordered to" labels of the indent lines (or the store refs). */
  orderedTo: string[];
  suppliers: string[];
  statuses: OrderStatus[];
  /** Ordered value (Rs) where a rate is known. */
  orderValue: number | null;
  lineIds: number[];
  /** Supplier rule: length to order, and the flag when longer than the supplier's max bar. */
  supplierLengthMm: number | null;
  overMax: boolean;
  fullLength: boolean;
  marks: MarkRef[];
}

export interface SectionBlock {
  sectionKey: string;
  sectionLabel: string;
  rows: LengthRow[];
  pcs: number;
  bars: number;
  kg: number;
  newKg: number;
  stockKg: number;
  cutKg: number;
  scrapKg: number;
  orderValue: number;
  notOrderedKg: number;
}

export interface ItemRow {
  sectionKey: string;
  sectionLabel: string;
  item: string;
  pcsCustom: number;
  pcsStandard: number;
  pcsStock: number;
  /** Pieces already cut for the order (Puja 11-12-2026). */
  pcsCut: number;
  /** Custom pieces per bar seen for this item, e.g. [7]. */
  customPerBar: number[];
  netKg: number;
  stockNetKg: number;
  cutNetKg: number;
  buyNetKg: number;
}

export interface SectionTonnage {
  sectionKey: string;
  sectionLabel: string;
  /** Bars to buy + store bars used + pieces already cut. */
  requiredKg: number;
  stockKg: number;
  cutKg: number;
  buyKg: number;
  /** Weight of the pieces (BOM). */
  netKg: number;
}

export interface StockUsedRow {
  stockId: number | null;
  ref: string;
  sectionKey: string;
  sectionLabel: string;
  lengthMm: number;
  kind: 'FULL' | 'OFFCUT' | 'RECEIVED' | 'ALLOCATED';
  barsUsed: number;
  pieces: number;
  kg: number;
}

export interface SupplierValue {
  supplier: string;
  kg: number;
  /** null when no line of this supplier has a rate yet. */
  value: number | null;
  rateMissingKg: number;
}

export interface IndentSummary {
  sections: SectionBlock[];
  tonnage: SectionTonnage[];
  items: ItemRow[];
  stockUsed: StockUsedRow[];
  stockUsedKg: number;
  bySupplier: SupplierValue[];
  totals: { requiredKg: number; stockKg: number; cutKg: number; buyKg: number; netKg: number; orderValue: number };
  /** Line-wise piece balance (section + cut length): required = from stock + already cut + to buy (Puja 11-12-2026). */
  balance: BalanceRow[];
}

const patternKey = (sectionKey: string, barLengthMm: number, lineType: LineType) => `${sectionKey}|${barLengthMm}|${lineType}`;
/** Row order inside a section: new purchase, from stock, already cut. */
const SOURCE_RANK: Record<LengthRow['source'], number> = { NEW: 0, STOCK: 1, CUT: 2 };

export function orderedBarsOf(l: { bars: number; bufferBars: number; ordered: OrderedTo }): number {
  return l.ordered.bars ?? l.bars + l.bufferBars;
}
/** Ordered weight: ordered bars x bar length x kg/m. */
export function orderedKgOf(l: { bars: number; bufferBars: number; barLengthMm: number; kgPerM: number; ordered: OrderedTo }): number {
  return r3(kgOf(l.barLengthMm, l.kgPerM) * orderedBarsOf(l));
}

/** The section-wise first view, item-wise split and old stock used, from one indent. */
export function summariseIndent(input: SummaryInput): IndentSummary {
  const { order, rule } = input;
  const orderLabel = `${order.poNumber}${order.client ? ` · ${order.client}` : ''}`;
  const kgm = (sectionKey: string, fallback = 0) => input.sections[sectionKey]?.kgPerM ?? fallback;

  // Patterns per (section, bar length, line type).
  const pats = new Map<string, BarPattern[]>();
  for (const p of input.patterns) {
    const k = patternKey(p.sectionKey, p.barLengthMm, p.lineType);
    pats.set(k, [...(pats.get(k) ?? []), p]);
  }
  const marksOf = (ps: BarPattern[]): MarkRef[] => {
    const m = new Map<string, MarkRef>();
    for (const p of ps)
      for (const c of p.cuts) {
        const k = `${c.markNo}|${c.lengthMm}`;
        const cur = m.get(k) ?? { orderLabel, markNo: c.markNo, item: itemOfMark(c.markNo), pieceLengthMm: c.lengthMm, pcs: 0 };
        cur.pcs += p.count;
        m.set(k, cur);
      }
    return [...m.values()].sort((a, b) => b.pcs - a.pcs || a.markNo.localeCompare(b.markNo));
  };
  const scrapOf = (ps: BarPattern[], k: number) => ps.reduce((a, p) => a + kgOf(p.offcutMm, k) * p.count, 0);

  const rows: LengthRow[] = [];
  // New purchase lines, grouped by section + bar length + line type.
  const groups = new Map<string, SummaryLine[]>();
  for (const l of input.lines) {
    const k = patternKey(l.sectionKey, l.barLengthMm, l.lineType);
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  for (const [k, ls] of groups) {
    const f = ls[0];
    const ps = pats.get(k) ?? [];
    const k1 = kgm(f.sectionKey, f.kgPerM);
    const bars = ls.reduce((a, l) => a + l.bars + l.bufferBars, 0);
    const pcs = ps.reduce((a, p) => a + p.cuts.length * p.count, 0);
    const perBar = new Set(ps.map((p) => p.cuts.length));
    const cutBars = ps.reduce((a, p) => a + p.count, 0);
    const kg = ls.reduce((a, l) => a + l.wtKg, 0);
    const stockKg = ls.reduce((a, l) => a + lineStockKg(l), 0);
    const scrap = scrapOf(ps, k1);
    const priced = ls.filter((l) => l.ordered.rate !== null && l.ordered.kind !== 'STOCK');
    const sl = supplierLength(f.barLengthMm, f.lineType, rule);
    rows.push({
      key: `N|${k}`,
      sectionKey: f.sectionKey,
      sectionLabel: f.sectionLabel,
      barLengthMm: f.barLengthMm,
      lengthType: lengthTypeOf(f.lineType, f.barLengthMm, undefined, rule.maxBarMm),
      source: ls.every((l) => l.ordered.kind === 'STOCK') ? 'STOCK' : 'NEW',
      pcs,
      bars,
      kg: r3(kg),
      stockKg: r3(stockKg),
      cutKg: 0,
      buyKg: r3(kg - stockKg),
      stockRefs: ls.filter((l) => l.ordered.kind === 'STOCK').map((l) => splitLineRef(l)),
      piecesPerBar: perBar.size === 1 ? [...perBar][0] : cutBars > 0 ? r1(pcs / cutBars) : (f.piecesPerBar ?? null),
      scrapKg: r3(scrap),
      scrapPct: kg > 0 ? r1((scrap / kg) * 100) : 0,
      orderedTo: [...new Set(ls.map((l) => orderedToLabel(l.ordered)))],
      suppliers: [...new Set(ls.map((l) => supplierOf(l.ordered)))],
      statuses: [...new Set(ls.map((l) => orderStatus(l.ordered.kind, orderedBarsOf(l), l.receivedBars)))],
      orderValue: priced.length ? r2(priced.reduce((a, l) => a + orderedKgOf(l) * (l.ordered.rate ?? 0), 0)) : null,
      lineIds: ls.map((l) => l.id),
      supplierLengthMm: sl.lengthMm,
      overMax: sl.overMax,
      fullLength: sl.fullLength,
      marks: marksOf(ps),
    });
  }
  // Old stock: grouped by section + length + kind, bars assigned to the order by Puja (IND-<order>-STOCK) apart as
  // "From stock (assigned)" (09-12-2026). Store patterns of one section + length go with the first group only.
  const stockGroups = new Map<string, SummaryStock[]>();
  for (const s of [...input.stock].sort((a, b) => Number(!!b.assigned) - Number(!!a.assigned))) {
    if (!(s.barsUsed > 0)) continue;
    const k = `${s.sectionKey}|${s.lengthMm}|${s.kind}${s.assigned ? '|A' : ''}`;
    stockGroups.set(k, [...(stockGroups.get(k) ?? []), s]);
  }
  const patsTaken = new Set<string>();
  for (const [k, ss] of stockGroups) {
    const f = ss[0];
    const k1 = kgm(f.sectionKey);
    const pk = patternKey(f.sectionKey, f.lengthMm, 'STOCK');
    const ps = patsTaken.has(pk) ? [] : (pats.get(pk) ?? []);
    patsTaken.add(pk);
    const bars = ss.reduce((a, s) => a + s.barsUsed, 0);
    const pcs = ss.reduce((a, s) => a + s.pieces, 0);
    const kg = kgOf(f.lengthMm, k1) * bars;
    const scrap = scrapOf(ps, k1);
    const marks = marksOf(ps);
    for (const s of ss)
      if (s.forLengthMm && s.pieces > 0) marks.push({ orderLabel, markNo: `(${s.forLengthMm} mm pieces)`, item: '–', pieceLengthMm: s.forLengthMm, pcs: s.pieces });
    rows.push({
      key: `S|${k}`,
      sectionKey: f.sectionKey,
      sectionLabel: f.sectionLabel,
      barLengthMm: f.lengthMm,
      lengthType: lengthTypeOf('STOCK', f.lengthMm, f.kind),
      source: 'STOCK',
      pcs,
      bars,
      kg: r3(kg),
      stockKg: r3(kg),
      cutKg: 0,
      buyKg: 0,
      stockRefs: ss.map((s) => ({
        kind: 'STORE' as const,
        ref: s.stockId ? `Store row #${s.stockId}` : s.note?.trim() || 'Store stock',
        stockId: s.stockId,
        lotId: null,
        lengthMm: s.lengthMm,
        bars: s.barsUsed,
        pcs: s.pieces,
        kg: r3(kgOf(s.lengthMm, k1) * s.barsUsed),
        markNo: null,
        assigned: !!s.assigned,
      })),
      piecesPerBar: bars > 0 ? r1(pcs / bars) : null,
      scrapKg: r3(scrap),
      scrapPct: kg > 0 ? r1((scrap / kg) * 100) : 0,
      orderedTo: [f.assigned ? STOCK_ASSIGNED_LABEL : 'From stock'],
      suppliers: [f.assigned ? 'Assigned stock' : 'Old stock'],
      statuses: ['FROM_STOCK'],
      orderValue: null,
      lineIds: [],
      supplierLengthMm: null,
      overMax: false,
      fullLength: false,
      marks,
    });
  }

  // Received bars given to the order (lot allocation) and approved stock allocations are netted off before the planner,
  // so they are not in the patterns: one "from stock" row per section + length (Puja 11-12-2026: every indent line,
  // met from stock too – the order's summary and the RM indent register show the same split).
  const label = new Map<string, string>([
    ...(input.alreadyCut ?? []).flatMap((c) => (c.sectionLabel ? [[c.sectionKey, c.sectionLabel] as const] : [])),
    ...input.lines.map((l) => [l.sectionKey, l.sectionLabel] as const),
    ...input.stock.map((s) => [s.sectionKey, s.sectionLabel] as const),
  ]);
  const recGroups = new Map<string, SummaryReceived[]>();
  for (const u of input.received ?? []) {
    if (!(u.barsUsed > 0)) continue;
    const k = `${u.sectionKey}|${u.lengthMm}`;
    recGroups.set(k, [...(recGroups.get(k) ?? []), u]);
    if (!label.has(u.sectionKey)) label.set(u.sectionKey, u.sectionLabel);
  }
  const allocGroups = new Map<string, SummaryFromStock[]>();
  for (const a of input.fromStock ?? []) {
    if (!(a.pcs > 0)) continue;
    const k = `${a.sectionKey ?? ''}|${a.lengthMm}`;
    allocGroups.set(k, [...(allocGroups.get(k) ?? []), a]);
  }
  const labelOf = (sectionKey: string) => label.get(sectionKey) ?? (sectionKey || '–');
  const piecesOf = (ps: { markNo: string; lengthMm: number; pcs: number }[]): MarkRef[] => {
    const m = new Map<string, MarkRef>();
    for (const p of ps) {
      const k = `${p.markNo}|${p.lengthMm}`;
      const cur = m.get(k) ?? { orderLabel, markNo: p.markNo, item: itemOfMark(p.markNo), pieceLengthMm: p.lengthMm, pcs: 0 };
      cur.pcs += p.pcs;
      m.set(k, cur);
    }
    return [...m.values()].sort((a, b) => b.pcs - a.pcs || a.markNo.localeCompare(b.markNo));
  };
  const stockRow = (r: Pick<LengthRow, 'key' | 'sectionKey' | 'barLengthMm' | 'lengthType' | 'pcs' | 'bars' | 'kg' | 'stockRefs' | 'piecesPerBar' | 'orderedTo' | 'suppliers' | 'marks'>): LengthRow => ({
    ...r,
    sectionLabel: labelOf(r.sectionKey),
    source: 'STOCK',
    stockKg: r.kg,
    cutKg: 0,
    buyKg: 0,
    scrapKg: 0,
    scrapPct: 0,
    statuses: ['FROM_STOCK'],
    orderValue: null,
    lineIds: [],
    supplierLengthMm: null,
    overMax: false,
    fullLength: false,
  });
  for (const [k, us] of recGroups) {
    const f = us[0];
    const k1 = kgm(f.sectionKey);
    const bars = us.reduce((a, u) => a + u.barsUsed, 0);
    const pieces = us.flatMap((u) => u.pieces);
    const pcs = pieces.reduce((a, p) => a + p.pcs, 0);
    rows.push(
      stockRow({
        key: `R|${k}`,
        sectionKey: f.sectionKey,
        barLengthMm: f.lengthMm,
        lengthType: 'RECEIVED',
        pcs,
        bars,
        kg: r3(kgOf(f.lengthMm, k1) * bars),
        stockRefs: us.map((u) => ({ kind: 'RECEIVED' as const, ref: u.source, stockId: null, lotId: u.lotId, lengthMm: u.lengthMm, bars: u.barsUsed, pcs: u.pieces.reduce((a, p) => a + p.pcs, 0), kg: r3(kgOf(u.lengthMm, k1) * u.barsUsed), markNo: null, assigned: false })),
        piecesPerBar: bars > 0 ? r1(pcs / bars) : null,
        orderedTo: [...new Set(us.map((u) => u.source))],
        suppliers: ['Received bars'],
        marks: piecesOf(pieces),
      }),
    );
  }
  for (const [k, as] of allocGroups) {
    const f = as[0];
    const sk = f.sectionKey ?? '';
    const k1 = kgm(sk);
    const pcs = as.reduce((a, x) => a + x.pcs, 0);
    const src = (x: SummaryFromStock) => x.source?.trim() || 'Approved stock allocation';
    rows.push(
      stockRow({
        key: `A|${k}`,
        sectionKey: sk,
        barLengthMm: f.lengthMm,
        lengthType: 'ALLOCATED',
        pcs,
        bars: 0,
        kg: r3(kgOf(f.lengthMm, k1) * pcs),
        stockRefs: as.map((x) => ({ kind: 'ALLOCATED' as const, ref: src(x), stockId: null, lotId: null, lengthMm: x.lengthMm, bars: 0, pcs: x.pcs, kg: r3(kgOf(x.lengthMm, k1) * x.pcs), markNo: x.markNo, assigned: false })),
        piecesPerBar: null,
        orderedTo: [...new Set(as.map(src))],
        suppliers: ['Approved stock allocation'],
        marks: piecesOf(as),
      }),
    );
  }
  // Pieces already cut for the order (Puja 11-12-2026, OZ26D08-001): netted off before the planner – one "already cut"
  // row per section + cut length (piece weight), so required = from stock + already cut + to buy.
  const cutGroups = new Map<string, AlreadyCutLine[]>();
  for (const c of input.alreadyCut ?? []) {
    if (!(c.pcs > 0)) continue;
    const k = `${c.sectionKey}|${c.lengthMm}`;
    cutGroups.set(k, [...(cutGroups.get(k) ?? []), c]);
  }
  for (const [k, cs] of cutGroups) {
    const f = cs[0];
    const k1 = kgm(f.sectionKey);
    const pcs = cs.reduce((a, c) => a + c.pcs, 0);
    const kg = r3(kgOf(f.lengthMm, k1) * pcs);
    rows.push({
      key: `C|${k}`,
      sectionKey: f.sectionKey,
      sectionLabel: labelOf(f.sectionKey),
      barLengthMm: f.lengthMm,
      lengthType: 'ALREADY_CUT',
      source: 'CUT',
      pcs,
      bars: 0,
      kg,
      stockKg: 0,
      cutKg: kg,
      buyKg: 0,
      stockRefs: [],
      piecesPerBar: null,
      scrapKg: 0,
      scrapPct: 0,
      orderedTo: ['Already cut (cutting entries of the order)'],
      suppliers: ['Already cut'],
      statuses: ['ALREADY_CUT'],
      orderValue: null,
      lineIds: [],
      supplierLengthMm: null,
      overMax: false,
      fullLength: false,
      marks: piecesOf(cs),
    });
  }

  // Section blocks.
  const sectionMap = new Map<string, SectionBlock>();
  for (const r of rows) {
    const b = sectionMap.get(r.sectionKey) ?? { sectionKey: r.sectionKey, sectionLabel: r.sectionLabel, rows: [], pcs: 0, bars: 0, kg: 0, newKg: 0, stockKg: 0, cutKg: 0, scrapKg: 0, orderValue: 0, notOrderedKg: 0 };
    b.rows.push(r);
    b.pcs += r.pcs;
    b.bars += r.bars;
    b.kg += r.kg;
    // Puja 11-12-2026: a line set From stock (split by an approved stock assign) is stock, not to buy.
    b.stockKg += r.stockKg;
    b.cutKg += r.cutKg;
    b.newKg += r.buyKg;
    b.scrapKg += r.scrapKg;
    b.orderValue += r.orderValue ?? 0;
    sectionMap.set(r.sectionKey, b);
  }
  for (const l of input.lines) {
    if (l.ordered.kind === 'NOT_ORDERED' || l.ordered.kind === 'QUOTE_AWAITED' || l.ordered.kind === 'HELD') {
      const b = sectionMap.get(l.sectionKey);
      if (b) b.notOrderedKg += l.wtKg;
    }
  }
  const typeOrder = (t: LengthType) => LENGTH_TYPES.indexOf(t);
  const sections = [...sectionMap.values()]
    .map((b) => ({
      ...b,
      rows: b.rows.sort((a, c) => SOURCE_RANK[a.source] - SOURCE_RANK[c.source] || typeOrder(a.lengthType) - typeOrder(c.lengthType) || c.barLengthMm - a.barLengthMm),
      kg: r3(b.kg),
      newKg: r3(b.newKg),
      stockKg: r3(b.stockKg),
      cutKg: r3(b.cutKg),
      scrapKg: r3(b.scrapKg),
      orderValue: r2(b.orderValue),
      notOrderedKg: r3(b.notOrderedKg),
    }))
    .sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel));

  // Item-wise split (pieces) from the patterns.
  const items = new Map<string, ItemRow>();
  for (const p of input.patterns) {
    const k1 = kgm(p.sectionKey);
    for (const c of p.cuts) {
      const item = itemOfMark(c.markNo);
      const key = `${p.sectionKey}|${item}`;
      const it = items.get(key) ?? { sectionKey: p.sectionKey, sectionLabel: label.get(p.sectionKey) ?? p.sectionLabel, item, pcsCustom: 0, pcsStandard: 0, pcsStock: 0, pcsCut: 0, customPerBar: [], netKg: 0, stockNetKg: 0, cutNetKg: 0, buyNetKg: 0 };
      const kg = kgOf(c.lengthMm, k1) * p.count;
      if (p.lineType === 'STOCK') {
        it.pcsStock += p.count;
        it.stockNetKg += kg;
      } else {
        if (p.lineType === 'CUSTOM') {
          it.pcsCustom += p.count;
          if (!it.customPerBar.includes(p.cuts.length)) it.customPerBar.push(p.cuts.length);
        } else it.pcsStandard += p.count;
        it.buyNetKg += kg;
      }
      it.netKg += kg;
      items.set(key, it);
    }
  }
  // Pieces cut from received bars / approved allocations: from stock as well; pieces already cut: their own column.
  const stockPiece = (sectionKey: string, markNo: string, lengthMm: number, pcs: number, cut = false) => {
    const item = itemOfMark(markNo);
    const key = `${sectionKey}|${item}`;
    const it = items.get(key) ?? { sectionKey, sectionLabel: labelOf(sectionKey), item, pcsCustom: 0, pcsStandard: 0, pcsStock: 0, pcsCut: 0, customPerBar: [], netKg: 0, stockNetKg: 0, cutNetKg: 0, buyNetKg: 0 };
    const kg = kgOf(lengthMm, kgm(sectionKey)) * pcs;
    if (cut) {
      it.pcsCut += pcs;
      it.cutNetKg += kg;
    } else {
      it.pcsStock += pcs;
      it.stockNetKg += kg;
    }
    it.netKg += kg;
    items.set(key, it);
  };
  for (const us of recGroups.values()) for (const u of us) for (const p of u.pieces) stockPiece(u.sectionKey, p.markNo, p.lengthMm, p.pcs);
  for (const as of allocGroups.values()) for (const a of as) stockPiece(a.sectionKey ?? '', a.markNo, a.lengthMm, a.pcs);
  for (const cs of cutGroups.values()) for (const c of cs) stockPiece(c.sectionKey, c.markNo, c.lengthMm, c.pcs, true);
  const itemRows = [...items.values()]
    .map((i) => ({ ...i, netKg: r3(i.netKg), stockNetKg: r3(i.stockNetKg), cutNetKg: r3(i.cutNetKg), buyNetKg: r3(i.buyNetKg), customPerBar: i.customPerBar.sort((a, b) => b - a) }))
    .sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel) || a.item.localeCompare(b.item));

  // Section tonnage: bars to buy + store bars used + pieces already cut; net = pieces.
  const tonnage: SectionTonnage[] = sections.map((s) => {
    const net = itemRows.filter((i) => i.sectionKey === s.sectionKey).reduce((a, i) => a + i.netKg, 0);
    return { sectionKey: s.sectionKey, sectionLabel: s.sectionLabel, requiredKg: r3(s.newKg + s.stockKg + s.cutKg), stockKg: s.stockKg, cutKg: s.cutKg, buyKg: s.newKg, netKg: r3(net) };
  });

  const stockUsed: StockUsedRow[] = input.stock
    .filter((s) => s.barsUsed > 0)
    .map((s): StockUsedRow => ({
      stockId: s.stockId,
      ref: `${s.stockId ? `Store #${s.stockId}` : (s.note ?? '–')}${s.assigned ? ' – assigned to this order' : ''}`,
      sectionKey: s.sectionKey,
      sectionLabel: s.sectionLabel,
      lengthMm: s.lengthMm,
      kind: s.kind,
      barsUsed: s.barsUsed,
      pieces: s.pieces,
      kg: r3(kgOf(s.lengthMm, kgm(s.sectionKey)) * s.barsUsed),
    }))
    .concat(
      [...recGroups.values()].flat().map((u) => ({
        stockId: null,
        ref: u.source,
        sectionKey: u.sectionKey,
        sectionLabel: labelOf(u.sectionKey),
        lengthMm: u.lengthMm,
        kind: 'RECEIVED' as const,
        barsUsed: u.barsUsed,
        pieces: u.pieces.reduce((a, p) => a + p.pcs, 0),
        kg: r3(kgOf(u.lengthMm, kgm(u.sectionKey)) * u.barsUsed),
      })),
      [...allocGroups.values()].flat().map((a) => ({
        stockId: null,
        ref: `${a.source?.trim() || 'Approved stock allocation'} → ${a.markNo}`,
        sectionKey: a.sectionKey ?? '',
        sectionLabel: labelOf(a.sectionKey ?? ''),
        lengthMm: a.lengthMm,
        kind: 'ALLOCATED' as const,
        barsUsed: 0,
        pieces: a.pcs,
        kg: r3(kgOf(a.lengthMm, kgm(a.sectionKey ?? '')) * a.pcs),
      })),
    )
    .sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel) || b.lengthMm - a.lengthMm);

  // Ordered value per supplier.
  const sup = new Map<string, SupplierValue>();
  for (const l of input.lines) {
    const name = supplierOf(l.ordered);
    const v = sup.get(name) ?? { supplier: name, kg: 0, value: null, rateMissingKg: 0 };
    const kg = orderedKgOf(l);
    v.kg += kg;
    if (l.ordered.rate !== null) v.value = (v.value ?? 0) + kg * l.ordered.rate;
    else v.rateMissingKg += kg;
    sup.set(name, v);
  }
  const bySupplier = [...sup.values()].map((v) => ({ ...v, kg: r3(v.kg), value: v.value === null ? null : r2(v.value), rateMissingKg: r3(v.rateMissingKg) })).sort((a, b) => b.kg - a.kg);

  const totals = tonnage.reduce(
    (a, t) => ({ requiredKg: a.requiredKg + t.requiredKg, stockKg: a.stockKg + t.stockKg, cutKg: a.cutKg + t.cutKg, buyKg: a.buyKg + t.buyKg, netKg: a.netKg + t.netKg, orderValue: a.orderValue }),
    { requiredKg: 0, stockKg: 0, cutKg: 0, buyKg: 0, netKg: 0, orderValue: r2(sections.reduce((a, s) => a + s.orderValue, 0)) },
  );
  // Line-wise piece balance (Puja 11-12-2026): section + cut length, required = from stock + already cut + to buy.
  const balance = pieceBalance({
    patterns: input.patterns,
    fromStock: input.fromStock ?? [],
    received: (input.received ?? []).filter((u) => u.barsUsed > 0),
    alreadyCut: input.alreadyCut ?? [],
    kgPerM: Object.fromEntries(Object.entries(input.sections).map(([k, v]) => [k, v.kgPerM])),
    labels: Object.fromEntries(label),
  });
  return {
    sections,
    tonnage,
    items: itemRows,
    stockUsed,
    stockUsedKg: r3(stockUsed.reduce((a, s) => a + s.kg, 0)),
    bySupplier,
    totals: { requiredKg: r3(totals.requiredKg), stockKg: r3(totals.stockKg), cutKg: r3(totals.cutKg), buyKg: r3(totals.buyKg), netKg: r3(totals.netKg), orderValue: totals.orderValue },
    balance,
  };
}

// ------------------------------------------------------------- store stock tonnage

export interface StockTonnageRow {
  sectionKey: string;
  lengthMm: number;
  qty: number;
  reservedNos: number;
  active: boolean;
}

/** kg of one stock line: length x nos x kg/m (0 when the section has no kg/m). */
export const stockLineKg = (lengthMm: number, nos: number, kgPerM: number | null | undefined) => r3(kgOf(lengthMm, kgPerM ?? 0) * nos);

/** Per section and overall: kg in store and kg reserved (active rows only). */
export function stockTonnage(rows: StockTonnageRow[], kgm: Record<string, number>) {
  const by = new Map<string, { sectionKey: string; inStoreKg: number; reservedKg: number; nos: number; reservedNos: number; noKgm: boolean }>();
  for (const r of rows) {
    if (!r.active || r.qty <= 0) continue;
    const s = by.get(r.sectionKey) ?? { sectionKey: r.sectionKey, inStoreKg: 0, reservedKg: 0, nos: 0, reservedNos: 0, noKgm: !(kgm[r.sectionKey] > 0) };
    const res = Math.min(r.qty, Math.max(0, r.reservedNos));
    s.inStoreKg += kgOf(r.lengthMm, kgm[r.sectionKey] ?? 0) * r.qty;
    s.reservedKg += kgOf(r.lengthMm, kgm[r.sectionKey] ?? 0) * res;
    s.nos += r.qty;
    s.reservedNos += res;
    by.set(r.sectionKey, s);
  }
  const sections = [...by.values()].map((s) => ({ ...s, inStoreKg: r3(s.inStoreKg), reservedKg: r3(s.reservedKg) })).sort((a, b) => a.sectionKey.localeCompare(b.sectionKey));
  return {
    sections,
    inStoreKg: r3(sections.reduce((a, s) => a + s.inStoreKg, 0)),
    reservedKg: r3(sections.reduce((a, s) => a + s.reservedKg, 0)),
  };
}

// ------------------------------------------------------------- ordered RM rate for costing

export interface OrderedRateLine {
  sectionKey: string;
  kg: number;
  rate: number | null;
  ref: string;
}

/** Ordered Rs/kg per section (weighted by ordered kg) for PO costing; lines without a rate are skipped. */
export function orderedRatesBySection(lines: OrderedRateLine[]): Record<string, { rate: number; ref: string }> {
  const acc = new Map<string, { kg: number; amt: number; refs: Set<string> }>();
  for (const l of lines) {
    if (l.rate === null || !(l.rate > 0) || !(l.kg > 0)) continue;
    const a = acc.get(l.sectionKey) ?? { kg: 0, amt: 0, refs: new Set<string>() };
    a.kg += l.kg;
    a.amt += l.kg * l.rate;
    a.refs.add(l.ref);
    acc.set(l.sectionKey, a);
  }
  return Object.fromEntries([...acc].map(([k, a]) => [k, { rate: r2(a.amt / a.kg), ref: [...a.refs].join(', ') }]));
}
