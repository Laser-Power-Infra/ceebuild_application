// RM indent register (Puja 11-12-2026: "RM Indent (/planning/indent) must show every indent line of every order,
// including lines met fully or partly from stock"). Pure part – tests/indentRegister.test.ts; the data side is
// src/modules/rm/server/indentRegister.ts, the screen src/modules/rm/ui/IndentRegister.tsx (/planning/indent and
// Order › RM indent).
//  - ISSUED indents only (Puja 11-12-2026: "indents not issued, still in Draft, are not to appear under RM indents"): per
//    order the latest issued primary + its issued supplementary indents. Drafts, cancelled and legacy indents stay out
//    (a draft is generated / issued on the order's own RM Indent tab, which keeps listing it).
//  - Required / from stock / to buy come from the order's indent summary (summariseIndent – one calculation, the order's
//    "Summary – MT required, from stock, to buy"): bar lines one row per indent line (section + bar length + type + mark,
//    the parts of a line split by an approved stock assign put back together), a part set From stock = from stock;
//    store bars, received bars given to the order and approved stock allocations = "Met from stock" rows with the lots;
//    pieces already cut for the order (Puja 11-12-2026, src/lib/rm/alreadyCut.ts) = "Already cut" rows (pieces) –
//    required = from stock + already cut + to buy.
//  - Status: Hold (order BOM / drawing on hold, purchase close request / alternate size waiting) > Met from stock > Part
//    from stock > Received > Ordered (PO no. on the line, or "Ordered to" set by a person – a routing rule alone is still
//    "To buy") > To buy. Hold lines are never hidden.
//  - Who / when a stock lot was given to the order comes from the audit trail (stock allocation approval, edit_logs of the
//    store row, lot allocation row, the split line); a store bar only picked by the planner = "Planned on <indent>".
//  - Purchase lists are unchanged: the RM purchase plan / purchase section read their own open lines, never this.
//  - Tracked by the indent no. only (Puja 11-12-2026: "party PO no not reqd on the RM indent sheet" / "tracking only
//    through indent no against clients"): no party name, party PO no. or docket no. in the rows, the screen or the Excel;
//    the indent no. (IND-<order>-<n>) opens the order inside the app. Filters: src/lib/rm/indentRegisterFilter.ts.

import type { LineType } from '@/lib/planning/cutting';
import { LENGTH_TYPE_LABEL, lengthTypeOf, lineStockKg, orderedToLabel, splitLineRef, type LengthRow, type OrderStatus, type OrderedTo, type StockRef } from '@/lib/planning/indentView';

export const REGISTER_STATUSES = ['To buy', 'Ordered', 'Received', 'Met from stock', 'Part from stock', 'Already cut', 'Hold'] as const;
export type RegisterStatus = (typeof REGISTER_STATUSES)[number];
export type SupplyStatus = Exclude<RegisterStatus, 'Hold'>;

/** "Ordered to" set by a rule only (supplier routing / purchase split): the PO is still to be placed. */
export const RULE_ORDERED_BY: readonly string[] = ['Supplier routing rule', 'Purchase split rule'];

/** Indent type words (screen + Excel). */
export const INDENT_KIND_LABEL = { PRIMARY: 'Primary', SUPPLEMENTARY: 'Supplementary' } as const;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

// ------------------------------------------------------------- current indents

export interface IndentHead {
  id: number;
  orderId: number;
  kind: string;
  status: string;
}

/** Per order: the latest issued primary + every issued supplementary indent. A draft is never on the register (Puja 11-12-2026). */
export function currentIndentIds(heads: IndentHead[]): number[] {
  const byOrder = new Map<number, IndentHead[]>();
  for (const h of heads) if (h.status === 'ISSUED') byOrder.set(h.orderId, [...(byOrder.get(h.orderId) ?? []), h]);
  const out: number[] = [];
  for (const hs of byOrder.values()) {
    const primary = hs.filter((h) => h.kind === 'PRIMARY').sort((a, b) => b.id - a.id)[0];
    if (primary) out.push(primary.id);
    for (const h of hs) if (h.kind === 'SUPPLEMENTARY') out.push(h.id);
  }
  return out.sort((a, b) => a - b);
}

// ------------------------------------------------------------- input

export interface RegisterLineIn {
  id: number;
  sectionKey: string;
  sectionLabel: string;
  barLengthMm: number;
  lineType: LineType;
  forMark: string | null;
  piecesPerBar: number | null;
  bars: number;
  bufferBars: number;
  wtKg: number;
  ordered: OrderedTo;
  orderedByName: string | null;
  /** ISO date-time */
  orderedAt: string | null;
  /** Not ordered / ordered / partly received / received / from stock (received vs ordered bars, as on the order's tab). */
  status: OrderStatus;
  receivedKg: number;
  /** BOM marks cut from the line's bars. */
  marks: string[];
  deliveryDate: string | null;
  /** Purchase hold on the line: close request / alternate size awaiting approval. */
  lineHold?: string | null;
  /** Purchase closed the line (CLOSED / SHORT_CLOSED): nothing more to come. */
  closed?: string | null;
}

export interface RegisterIndentIn {
  /** Internal link to the order only (never shown – the line is tracked by the indent no.). */
  orderId: number;
  indentId: number;
  indentNo: string;
  kind: 'PRIMARY' | 'SUPPLEMENTARY';
  status: 'DRAFT' | 'ISSUED';
  createdByName: string | null;
  /** ISO date-time */
  createdAt: string | null;
  lines: RegisterLineIn[];
  /** The indent summary's length rows (summariseIndent): the stock rows (store / received / allocation) come from here. */
  summaryRows: LengthRow[];
  /** Order on hold (BOM / drawing awaiting the client): the reason, else null. */
  orderHold: string | null;
}

export interface LotAudit {
  /** yyyy-mm-dd */
  at: string | null;
  by: string | null;
  /** How the lot came to the order, e.g. "Approved stock allocation", "Planned on IND-26-1". */
  basis: string | null;
}

export type AuditOf = (ref: StockRef, ind: RegisterIndentIn) => LotAudit | null;

// ------------------------------------------------------------- output

export interface LotUsed {
  kind: StockRef['kind'];
  lot: string;
  lengthMm: number;
  bars: number;
  pcs: number;
  kg: number;
  markNo: string | null;
  assignedAt: string | null;
  assignedBy: string | null;
  basis: string | null;
}

export interface RegisterRow {
  key: string;
  /** Internal link to the order only (never shown: no party name / PO no. / docket no. on the register). */
  orderId: number;
  indentId: number;
  indentNo: string;
  indentKind: 'PRIMARY' | 'SUPPLEMENTARY';
  /** Always issued: a draft indent is never on the register (Puja 11-12-2026). */
  indentStatus: 'ISSUED';
  indentStatusLabel: 'Issued';
  sectionKey: string;
  sectionLabel: string;
  lengthMm: number;
  /** Custom cut length / Standard 6 m / Store stock length / Received bars … */
  lengthType: string;
  marks: string[];
  /** Bars (bar lines, store / received bars) or pieces (approved allocations). */
  qty: number;
  qtyUnit: 'bars' | 'pcs' | 'nos';
  /** Bought-out item (bolts, fittings – src/lib/rm/boughtOut.ts): counted in nos., its kg is never in the steel MT. */
  boughtOut?: boolean;
  /** Nos. received – only on bought-out rows. */
  qtyReceived?: number;
  /** GMD physical stock matching this bought-out item (Puja 21-12-2026), or why it could not be looked up. */
  gmdStock?: { erpCode: string | null; text: string; availableQty: number; valveQty: number; freeQty: number }[] | string;
  qtyFromStock: number;
  /** Pieces already cut for the order (Puja 11-12-2026) – only on "Already cut" rows. */
  qtyAlreadyCut: number;
  qtyToBuy: number;
  /** required = from stock + already cut + to buy */
  requiredKg: number;
  fromStockKg: number;
  alreadyCutKg: number;
  toBuyKg: number;
  receivedKg: number;
  supplyStatus: SupplyStatus;
  status: RegisterStatus;
  orderedTo: string;
  /** "Ordered to" filter choices of the row (orderedToKey): supplier name, Local purchase – …, Not yet ordered, From stock … */
  orderedToKeys: string[];
  /** PO no. of the supplier order (Tally PO / mail PO). */
  poRef: string | null;
  deliveryDate: string | null;
  lots: LotUsed[];
  holdReason: string | null;
  lineIds: number[];
}

// ------------------------------------------------------------- ordered to (filter)

export const OT_NOT_ORDERED = 'Not yet ordered';
export const OT_FROM_STOCK = 'From stock';
export const OT_ALREADY_CUT = 'Already cut';

/**
 * One "Ordered to" choice per line for the register filter: the supplier's name (ordered, or routed by rule), "Quote
 * awaited – <supplier>", "Local purchase – <purchaser>", "Held – below 2 MT", "From stock", "Not yet ordered".
 */
export function orderedToKey(o: Pick<OrderedTo, 'kind' | 'name'>): string {
  const name = o.name?.trim() || null;
  switch (o.kind) {
    case 'SUPPLIER':
      return name ?? 'Supplier not named';
    case 'QUOTE_AWAITED':
      return `Quote awaited${name ? ` – ${name}` : ''}`;
    case 'LOCAL_PURCHASE':
      return `Local purchase${name ? ` – ${name}` : ''}`;
    case 'HELD':
      return 'Held – below 2 MT';
    case 'STOCK':
      return OT_FROM_STOCK;
    default:
      return OT_NOT_ORDERED;
  }
}

// ------------------------------------------------------------- status

/** A line counts as ordered with a PO no., anything received, or "Ordered to" set by a person (not a routing rule alone). */
export function isOrdered(l: Pick<RegisterLineIn, 'ordered' | 'orderedByName' | 'status'>): boolean {
  if (l.ordered.ref?.trim()) return true;
  if (l.status === 'RECEIVED' || l.status === 'PARTLY_RECEIVED') return true;
  return (l.ordered.kind === 'SUPPLIER' || l.ordered.kind === 'LOCAL_PURCHASE') && !RULE_ORDERED_BY.includes((l.orderedByName ?? '').trim());
}

/** Met from stock > Part from stock > Received > Ordered > To buy, from the line parts to buy and the kg met from stock. */
export function supplyStatusOf(buy: Pick<RegisterLineIn, 'ordered' | 'orderedByName' | 'status' | 'closed'>[], fromStockKg: number): SupplyStatus {
  if (!buy.length) return 'Met from stock';
  if (fromStockKg > 0) return 'Part from stock';
  if (buy.every((l) => !!l.closed || l.status === 'RECEIVED')) return 'Received';
  if (buy.some((l) => isOrdered(l))) return 'Ordered';
  return 'To buy';
}

const ymd = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null);

/** Lot audit of a stock line split by an approved stock assign: who / when on the line itself. */
function splitAudit(l: RegisterLineIn): LotAudit {
  return { at: ymd(l.orderedAt), by: l.orderedByName, basis: l.ordered.note?.trim() || 'From stock (approved)' };
}

/**
 * The party PO no. taken out of a stock-lot / note text (Puja 11-12-2026, tracking only through the indent no.): "Received
 * lot – Aanchal 04-12-2026, indent IND-31-1 (PO 112), Flat 50x6 6000 mm" → "…, indent IND-31-1, Flat 50x6 6000 mm"; a lot
 * known only by the PO ("Received lot – PO X1, Angle …") loses the PO part. Supplier PO refs on the line (poRef) stay.
 */
export function withoutPartyPo(text: string): string;
export function withoutPartyPo(text: string | null): string | null;
export function withoutPartyPo(text: string | null): string | null {
  if (text == null) return text;
  return text
    .replace(/\s*\(PO [^()]*\)/g, '')
    .replace(/(Received lot – (?:[^,]*, )?)PO [^,]+, /g, '$1')
    .replace(/(Received lot – )PO [^,]+$/g, '$1')
    .replace(/\s{2,}/g, ' ');
}

const lotOf = (ref: StockRef, a: LotAudit | null): LotUsed => ({
  kind: ref.kind,
  lot: withoutPartyPo(ref.ref),
  lengthMm: ref.lengthMm,
  bars: ref.bars,
  pcs: ref.pcs,
  kg: ref.kg,
  markNo: ref.markNo,
  assignedAt: a?.at ?? null,
  assignedBy: a?.by ?? null,
  basis: a?.basis ?? null,
});

const uniq = <T>(xs: T[]) => [...new Set(xs)];

// ------------------------------------------------------------- rows

/**
 * Every line of one issued indent: bar lines (to buy / ordered / received / part from stock) and the from-stock rows. A
 * draft indent gives no row (Puja 11-12-2026: "indents not issued, still in Draft, are not to appear under RM indents").
 */
export function registerRows(ind: RegisterIndentIn, auditOf?: AuditOf): RegisterRow[] {
  if (ind.status !== 'ISSUED') return [];
  const head = {
    orderId: ind.orderId,
    indentId: ind.indentId,
    indentNo: ind.indentNo,
    indentKind: ind.kind,
    indentStatus: 'ISSUED' as const,
    indentStatusLabel: 'Issued' as const,
  };
  const rows: RegisterRow[] = [];
  // Bar lines: one row per indent line; the parts of a line split by an approved stock assign go back together.
  const groups = new Map<string, RegisterLineIn[]>();
  for (const l of ind.lines) {
    const k = `${l.sectionKey}|${l.barLengthMm}|${l.lineType}|${l.forMark ?? ''}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  for (const [k, ls] of groups) {
    const f = ls[0];
    const stock = ls.filter((l) => l.ordered.kind === 'STOCK');
    const buy = ls.filter((l) => l.ordered.kind !== 'STOCK');
    const requiredKg = r3(ls.reduce((a, l) => a + l.wtKg, 0));
    const fromStockKg = r3(ls.reduce((a, l) => a + lineStockKg(l), 0));
    const supply = supplyStatusOf(buy, fromStockKg);
    const hold = ind.orderHold ?? (ls.map((l) => l.lineHold).find((h) => !!h) || null);
    const named = buy.length ? buy : stock;
    const dates = buy.map((l) => l.deliveryDate).filter((d): d is string => !!d).sort();
    const barsOf = (xs: RegisterLineIn[]) => xs.reduce((a, l) => a + l.bars + l.bufferBars, 0);
    rows.push({
      key: `${ind.indentId}|L|${k}`,
      ...head,
      sectionKey: f.sectionKey,
      sectionLabel: f.sectionLabel,
      lengthMm: f.barLengthMm,
      lengthType: LENGTH_TYPE_LABEL[lengthTypeOf(f.lineType, f.barLengthMm)],
      marks: f.forMark ? [f.forMark] : uniq(ls.flatMap((l) => l.marks)),
      qty: barsOf(ls),
      qtyUnit: 'bars',
      qtyFromStock: barsOf(stock),
      qtyAlreadyCut: 0,
      qtyToBuy: barsOf(buy),
      requiredKg,
      fromStockKg,
      alreadyCutKg: 0,
      toBuyKg: r3(requiredKg - fromStockKg),
      receivedKg: r3(buy.reduce((a, l) => a + (l.receivedKg || 0), 0)),
      supplyStatus: supply,
      status: hold ? 'Hold' : supply,
      orderedTo: uniq(named.map((l) => orderedToLabel(l.ordered) + (l.closed ? ` – purchase ${l.closed.toLowerCase().replace('_', '-')}` : ''))).join('; '),
      orderedToKeys: uniq(ls.map((l) => orderedToKey(l.ordered))),
      poRef: uniq(buy.map((l) => l.ordered.ref?.trim()).filter((x): x is string => !!x)).join(', ') || null,
      deliveryDate: dates[0] ?? null,
      lots: stock.map((l) => lotOf(splitLineRef(l), splitAudit(l))),
      holdReason: hold,
      lineIds: ls.map((l) => l.id),
    });
  }
  // From-stock rows of the summary: store bars, received bars given to the order, approved allocations (pieces); and the
  // pieces already cut for the order (Puja 11-12-2026) – "Already cut" rows (pieces, piece weight).
  for (const r of ind.summaryRows) {
    if (r.source === 'NEW' || r.lineIds.length) continue;
    const cut = r.source === 'CUT';
    const pcsOnly = cut || r.bars <= 0;
    const qty = pcsOnly ? r.pcs : r.bars;
    const supply: SupplyStatus = cut ? 'Already cut' : 'Met from stock';
    rows.push({
      key: `${ind.indentId}|${r.key}`,
      ...head,
      sectionKey: r.sectionKey,
      sectionLabel: r.sectionLabel,
      lengthMm: r.barLengthMm,
      lengthType: LENGTH_TYPE_LABEL[r.lengthType],
      marks: uniq(r.marks.map((m) => m.markNo)),
      qty,
      qtyUnit: pcsOnly ? 'pcs' : 'bars',
      qtyFromStock: cut ? 0 : qty,
      qtyAlreadyCut: cut ? qty : 0,
      qtyToBuy: 0,
      requiredKg: r.kg,
      fromStockKg: r.stockKg,
      alreadyCutKg: r.cutKg,
      toBuyKg: r.buyKg,
      receivedKg: 0,
      supplyStatus: supply,
      status: ind.orderHold ? 'Hold' : supply,
      orderedTo: withoutPartyPo(r.orderedTo.join('; ')),
      orderedToKeys: [cut ? OT_ALREADY_CUT : OT_FROM_STOCK],
      poRef: null,
      deliveryDate: null,
      lots: r.stockRefs.map((s) => lotOf(s, auditOf?.(s, ind) ?? null)),
      holdReason: ind.orderHold,
      lineIds: [],
    });
  }
  const stockLast = (r: RegisterRow) => Number(r.key.includes('|L|') ? 0 : 1);
  return rows.sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel) || stockLast(a) - stockLast(b) || b.lengthMm - a.lengthMm || a.key.localeCompare(b.key));
}

/** Rows of several indents: by indent no. (IND-<order>-<n>: the order, then the primary before its supplementary indents). */
export function sortRegister(rows: RegisterRow[]): RegisterRow[] {
  return [...rows].sort((a, b) => a.orderId - b.orderId || Number(a.indentKind === 'SUPPLEMENTARY') - Number(b.indentKind === 'SUPPLEMENTARY') || a.indentId - b.indentId);
}

/** Count per status (tab chips) + All. */
export function statusCounts(rows: Pick<RegisterRow, 'status'>[]): Record<RegisterStatus | 'All', number> {
  const c = Object.fromEntries([['All', rows.length], ...REGISTER_STATUSES.map((s) => [s, 0])]) as Record<RegisterStatus | 'All', number>;
  for (const r of rows) c[r.status]++;
  return c;
}

/** Steel totals of a set of rows (kg, bought-out items left out): required = from stock + already cut + to buy. */
export function registerTotals(all: (Pick<RegisterRow, 'requiredKg' | 'fromStockKg' | 'toBuyKg'> & { alreadyCutKg?: number; boughtOut?: boolean })[]) {
  const rows = all.filter((r) => !r.boughtOut);
  return {
    requiredKg: r3(rows.reduce((a, r) => a + r.requiredKg, 0)),
    fromStockKg: r3(rows.reduce((a, r) => a + r.fromStockKg, 0)),
    alreadyCutKg: r3(rows.reduce((a, r) => a + (r.alreadyCutKg ?? 0), 0)),
    toBuyKg: r3(rows.reduce((a, r) => a + r.toBuyKg, 0)),
  };
}

// ------------------------------------------------------------- audit of a stock lot

export interface StoreRowFact {
  id: number;
  note: string | null;
  reservedIndentNo: string | null;
  createdByName: string | null;
  /** ISO */
  createdAt: string | null;
}
export interface StoreLogFact {
  recordId: number;
  newValue: string | null;
  userName: string | null;
  /** ISO */
  createdAt: string;
}
export interface AllocationFact {
  orderId: number;
  sourceKind: string;
  sourceId: number;
  reservedStockId: number | null;
  markNo: string;
  cutLengthMm: number;
  /** Who decided (the approval), else who asked. */
  by: string | null;
  /** ISO */
  at: string | null;
}
export interface LotShareFact {
  lotId: number;
  orderId: number | null;
  basis: string;
  reason: string | null;
  createdByName: string | null;
  /** ISO */
  createdAt: string | null;
}
export interface AuditFacts {
  storeRows: StoreRowFact[];
  storeLogs: StoreLogFact[];
  allocations: AllocationFact[];
  lotShares: LotShareFact[];
}

const LOT_BASIS: Record<string, string> = {
  PRIORITY: 'Lot allocation – given by priority',
  MANUAL: 'Lot allocation – re-allocated by hand',
  COUNTED: 'Lot allocation – counted on the indent',
};
const mk = (m: string | null | undefined) => String(m ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hasCode = (text: string | null | undefined, code: string) => new RegExp(`${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9])`, 'i').test(String(text ?? ''));

/**
 * Who / when a stock lot was given to the order: the approved stock allocation, else the store row's edit_logs naming the
 * order's assign code (IND-<order>-STOCK) or the indent, else the row split off by the assign, else the lot allocation
 * row (received bars); a store bar only picked by the planner = "Planned on <indent>" by its maker.
 */
export function lotAudit(ref: StockRef, ind: Pick<RegisterIndentIn, 'orderId' | 'indentNo' | 'status' | 'createdByName' | 'createdAt'>, facts: AuditFacts): LotAudit {
  const planned: LotAudit = { at: ymd(ind.createdAt), by: ind.createdByName, basis: ind.status === 'DRAFT' ? `Planned on draft ${ind.indentNo} (reserved on issue)` : `Planned on ${ind.indentNo}` };
  const assignCode = `IND-${ind.orderId}-STOCK`;
  if (ref.kind === 'RECEIVED') {
    const s = facts.lotShares
      .filter((x) => x.lotId === ref.lotId && x.orderId === ind.orderId && LOT_BASIS[x.basis])
      .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))[0];
    return s ? { at: ymd(s.createdAt), by: s.createdByName, basis: s.reason?.trim() || LOT_BASIS[s.basis] } : planned;
  }
  if (ref.kind === 'ALLOCATED') {
    const a = facts.allocations.find((x) => x.orderId === ind.orderId && mk(x.markNo) === mk(ref.markNo) && x.cutLengthMm === ref.lengthMm);
    return a ? { at: ymd(a.at), by: a.by, basis: 'Approved stock allocation' } : planned;
  }
  if (!ref.stockId) return planned;
  const a = facts.allocations.find((x) => x.orderId === ind.orderId && (x.reservedStockId === ref.stockId || (x.sourceKind !== 'CUT_PIECE' && x.sourceId === ref.stockId)));
  if (a) return { at: ymd(a.at), by: a.by, basis: 'Approved stock allocation' };
  const row = facts.storeRows.find((r) => r.id === ref.stockId);
  const parent = Number(/Assigned from stock row #(\d+)/i.exec(row?.note ?? '')?.[1]) || null;
  const log = facts.storeLogs
    .filter((l) => (l.recordId === ref.stockId || l.recordId === parent) && (hasCode(l.newValue, assignCode) || hasCode(l.newValue, ind.indentNo)))
    .sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0];
  if (log) return { at: ymd(log.createdAt), by: log.userName, basis: hasCode(log.newValue, assignCode) ? 'Assigned to the order (approved)' : `Reserved on issue of ${ind.indentNo}` };
  if (row && hasCode(row.reservedIndentNo, assignCode)) return { at: ymd(row.createdAt), by: row.createdByName, basis: 'Assigned to the order (approved)' };
  return planned;
}

// ------------------------------------------------------------- Excel

export const REGISTER_EXCEL_HEAD = [
  'Indent',
  'Indent type',
  'Section',
  'Length (mm)',
  'Length type',
  'Marks',
  'Qty',
  'Unit',
  'Required (kg)',
  'From stock (kg)',
  'Already cut (kg)',
  'To buy (kg)',
  'Status',
  'Supply status',
  'Ordered to',
  'Supplier PO',
  'Delivery date',
  'Received (kg)',
  'Stock lot(s)',
  'Lot length (mm)',
  'Lot bars / pcs',
  'Date assigned',
  'Assigned by',
  'How assigned',
  'Hold reason',
] as const;

const dmy = (d: string | null) => (d ? d.split('-').reverse().join('-') : '');

/** One Excel row per register row (the same columns as the screen; several lots joined with "; "). */
export function registerExcelRow(r: RegisterRow): (string | number)[] {
  const lots = (f: (l: LotUsed) => string) => r.lots.map(f).join('; ');
  return [
    r.indentNo,
    INDENT_KIND_LABEL[r.indentKind],
    r.sectionLabel,
    r.boughtOut ? '' : r.lengthMm,
    r.lengthType,
    r.marks.join(', '),
    r.qty,
    r.qtyUnit,
    r.requiredKg,
    r.fromStockKg,
    r.alreadyCutKg,
    r.toBuyKg,
    r.status,
    r.supplyStatus,
    r.orderedTo,
    r.poRef ?? '',
    dmy(r.deliveryDate),
    r.receivedKg || '',
    lots((l) => l.lot),
    lots((l) => String(l.lengthMm)),
    lots((l) => (l.bars > 0 ? `${l.bars} bars${l.pcs ? ` / ${l.pcs} pcs` : ''}` : `${l.pcs} pcs`)),
    lots((l) => dmy(l.assignedAt) || '–'),
    lots((l) => l.assignedBy ?? '–'),
    lots((l) => l.basis ?? '–'),
    r.holdReason ?? '',
  ];
}
