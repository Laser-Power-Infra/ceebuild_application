/**
 * Purchase position per order × section (Puja 06-12-2026: "every main section shows 0 required, 0 ordered and 0 to
 * order" – only issued indents counted, Draft indents (Lanarsy IND-2-2 / 2-3, AKS IND-1-2) and orders without an
 * indent were left out, and mail POs such as Aanchal R-PO-138 were never recorded). Pure module.
 *
 *  Required      = indent lines of Issued indents (kg). Since Puja 11-12-2026 ("indents not issued, still in Draft, are
 *                  not to appear under RM indents") the data (purchasePositionData) brings no Draft line: the draft
 *                  fields below stay 0 and an order whose indent is still a draft is Not indented.
 *  Ordered       = lines with a PO ref / ordered to a supplier / local purchase / from stock (Draft too), at
 *                  wt × ordered bars / bars; mail POs are booked on indent lines, so they count here.
 *  Received      = receipt lots not rejected, by order + section (lot kg = standard kg).
 *  To order      = required − max(ordered, received) – never negative; Draft counts.
 *  Not indented  = live orders whose BOM has no indent yet: BOM kg by section ("BOM on hold" for held lines / orders).
 *  Legacy        = old indents of closed contracts: a separate column, record only, never pending.
 */

export interface PosIndentLine {
  orderId: number;
  poNumber: string;
  indentNo: string;
  indentStatus: string;
  sectionKey: string;
  sectionLabel: string | null;
  wtKg: number;
  /** kg covered by a PO / supplier / local purchase / stock (0 = not ordered). */
  orderedKg: number;
  poRef: string | null;
}

export interface PosBomLine {
  orderId: number;
  poNumber: string;
  sectionKey: string;
  sectionLabel: string | null;
  kg: number;
  /** "BOM on hold" (supply hold / order on hold), "BOM not confirmed" (draft BOM), null = confirmed BOM. */
  note: string | null;
}

export interface PosReceived {
  orderId: number;
  poNumber: string;
  sectionKey: string;
  sectionLabel: string | null;
  kg: number;
  /** Indent the lots were received against (lot's indent line, else the receipt's indent); null = not known. */
  indentNo?: string | null;
}

export interface PosRow {
  orderId: number;
  poNumber: string;
  sectionKey: string;
  label: string;
  /** "IND-2-2 (Draft)" … */
  indents: string[];
  requiredKg: number;
  draftKg: number;
  orderedKg: number;
  poRefs: string[];
  receivedKg: number;
  toOrderKg: number;
  notIndentedKg: number;
  notIndentedNote: string | null;
  legacyKg: number;
}

export interface PosSection {
  sectionKey: string;
  label: string;
  requiredKg: number;
  draftKg: number;
  orderedKg: number;
  receivedKg: number;
  toOrderKg: number;
  notIndentedKg: number;
  legacyKg: number;
  orders: number;
  poRefs: string[];
}

export interface PosTotals {
  requiredKg: number;
  draftKg: number;
  orderedKg: number;
  receivedKg: number;
  toOrderKg: number;
  /** To order on Draft indents (part of toOrderKg). */
  draftToOrderKg: number;
  notIndentedKg: number;
  notIndentedOnHoldKg: number;
  legacyKg: number;
}

const STATUS_TEXT: Record<string, string> = { ISSUED: 'Issued', DRAFT: 'Draft', LEGACY: 'Legacy' };
const r = (n: number) => Math.round(n);
const up = (s: string) => s.trim().toUpperCase();

export function purchasePosition(lines: PosIndentLine[], bom: PosBomLine[], received: PosReceived[]): { rows: PosRow[]; sections: PosSection[]; totals: PosTotals } {
  type Acc = PosRow & { draftReq: number; draftOrd: number; notes: Set<string> };
  const by = new Map<string, Acc>();
  const get = (orderId: number, poNumber: string, sectionKey: string, label: string | null): Acc => {
    const k = `${orderId}|${up(sectionKey)}`;
    let a = by.get(k);
    if (!a) {
      a = { orderId, poNumber, sectionKey: up(sectionKey), label: label || sectionKey, indents: [], requiredKg: 0, draftKg: 0, orderedKg: 0, poRefs: [], receivedKg: 0, toOrderKg: 0, notIndentedKg: 0, notIndentedNote: null, legacyKg: 0, draftReq: 0, draftOrd: 0, notes: new Set() };
      by.set(k, a);
    }
    if (!a.label || a.label === a.sectionKey) a.label = label || a.label;
    return a;
  };
  for (const l of lines) {
    const a = get(l.orderId, l.poNumber, l.sectionKey, l.sectionLabel);
    const tag = `${l.indentNo} (${STATUS_TEXT[l.indentStatus] ?? l.indentStatus})`;
    if (!a.indents.includes(tag)) a.indents.push(tag);
    if (l.indentStatus === 'LEGACY') {
      a.legacyKg += l.wtKg;
      continue;
    }
    a.requiredKg += l.wtKg;
    a.orderedKg += l.orderedKg;
    if (l.indentStatus === 'DRAFT') {
      a.draftKg += l.wtKg;
      a.draftReq += l.wtKg;
      a.draftOrd += l.orderedKg;
    }
    if (l.poRef && !a.poRefs.includes(l.poRef)) a.poRefs.push(l.poRef);
  }
  for (const b of bom) {
    const a = get(b.orderId, b.poNumber, b.sectionKey, b.sectionLabel);
    a.notIndentedKg += b.kg;
    if (b.note) a.notes.add(b.note);
  }
  for (const x of received) get(x.orderId, x.poNumber, x.sectionKey, x.sectionLabel).receivedKg += x.kg;

  const rows: PosRow[] = [];
  let draftToOrder = 0;
  let onHold = 0;
  for (const a of by.values()) {
    const covered = Math.max(a.orderedKg, a.receivedKg);
    a.toOrderKg = Math.max(0, a.requiredKg - covered);
    // Share of To order that sits on Draft indents (Draft lines not yet ordered, capped at the row's To order).
    draftToOrder += Math.min(a.toOrderKg, Math.max(0, a.draftReq - a.draftOrd));
    if (a.notes.has('BOM on hold')) onHold += a.notIndentedKg;
    const { draftReq, draftOrd, notes, ...row } = a;
    void draftReq;
    void draftOrd;
    rows.push({ ...row, notIndentedNote: notes.size ? [...notes].join(', ') : null });
  }
  rows.sort((x, y) => y.toOrderKg - x.toOrderKg || y.notIndentedKg - x.notIndentedKg || y.requiredKg - x.requiredKg || x.poNumber.localeCompare(y.poNumber) || x.label.localeCompare(y.label));

  const sec = new Map<string, PosSection & { orderSet: Set<number> }>();
  for (const x of rows) {
    const s = sec.get(x.sectionKey) ?? { sectionKey: x.sectionKey, label: x.label, requiredKg: 0, draftKg: 0, orderedKg: 0, receivedKg: 0, toOrderKg: 0, notIndentedKg: 0, legacyKg: 0, orders: 0, poRefs: [], orderSet: new Set<number>() };
    s.requiredKg += x.requiredKg;
    s.draftKg += x.draftKg;
    s.orderedKg += x.orderedKg;
    s.receivedKg += x.receivedKg;
    s.toOrderKg += x.toOrderKg;
    s.notIndentedKg += x.notIndentedKg;
    s.legacyKg += x.legacyKg;
    if (x.requiredKg > 0 || x.notIndentedKg > 0) s.orderSet.add(x.orderId);
    for (const p of x.poRefs) if (!s.poRefs.includes(p)) s.poRefs.push(p);
    sec.set(x.sectionKey, s);
  }
  const sections = [...sec.values()]
    .map(({ orderSet, ...s }) => ({ ...s, orders: orderSet.size, requiredKg: r(s.requiredKg), draftKg: r(s.draftKg), orderedKg: r(s.orderedKg), receivedKg: r(s.receivedKg), toOrderKg: r(s.toOrderKg), notIndentedKg: r(s.notIndentedKg), legacyKg: r(s.legacyKg) }))
    .sort((a, b) => b.toOrderKg - a.toOrderKg || b.notIndentedKg - a.notIndentedKg || b.requiredKg - a.requiredKg || b.legacyKg - a.legacyKg);
  const sum = (f: (x: PosRow) => number) => r(rows.reduce((t, x) => t + f(x), 0));
  const totals: PosTotals = {
    requiredKg: sum((x) => x.requiredKg),
    draftKg: sum((x) => x.draftKg),
    orderedKg: sum((x) => x.orderedKg),
    receivedKg: sum((x) => x.receivedKg),
    toOrderKg: sum((x) => x.toOrderKg),
    draftToOrderKg: r(draftToOrder),
    notIndentedKg: sum((x) => x.notIndentedKg),
    notIndentedOnHoldKg: r(onHold),
    legacyKg: sum((x) => x.legacyKg),
  };
  return {
    rows: rows.map((x) => ({ ...x, requiredKg: r(x.requiredKg), draftKg: r(x.draftKg), orderedKg: r(x.orderedKg), receivedKg: r(x.receivedKg), toOrderKg: r(x.toOrderKg), notIndentedKg: r(x.notIndentedKg), legacyKg: r(x.legacyKg) })),
    sections,
    totals,
  };
}

// ------------------------------------------------------------------ by indent (Purchase screens)

/**
 * One row of the Purchase screens' position list (Puja 11-12-2026, rule 240: "tracking only through indent no against
 * clients" – no client PO no., party, docket, project or order label on any Purchase screen). Keyed by indent no. +
 * section; the BOM of orders with no issued indent is one row per section (+ its note) with indentNo null. No order id,
 * no client field.
 */
export interface PosIndentRow {
  /** IND-… / LG-… as stored on rm_indents; null = "Not indented (BOM, no issued indent)". */
  indentNo: string | null;
  /** ISSUED / LEGACY (Draft lines are not in the data since 11-12-2026); null for the not-indented rows. */
  indentStatus: string | null;
  sectionKey: string;
  label: string;
  requiredKg: number;
  orderedKg: number;
  /** Supplier side only: supplier PO no. / "local – …" / supplier name / "from stock". */
  poRefs: string[];
  receivedKg: number;
  toOrderKg: number;
  notIndentedKg: number;
  /** "BOM on hold" / "BOM not confirmed" / "Draft indent – not issued" (joined), null = confirmed BOM. */
  notIndentedNote: string | null;
  legacyKg: number;
}

export interface PosIndentSection extends Omit<PosSection, 'orders'> {
  /** Issued indents with a requirement in the section (not the orders behind them). */
  indents: number;
}

/** Natural order of indent nos. (IND-4-2 before IND-4-10). */
export const byIndentNo = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

/**
 * The purchase position regrouped by indent no. + section. The figures are the order × section ones of
 * `purchasePosition` (the Purchase home tiles), split over the indents of that order and section so every total stays
 * the same (list total = tile):
 *   required / ordered / legacy = the indent's own lines;
 *   received = lots received against the indent (lot's indent line, else the receipt's indent); lots without one go to
 *              the order's issued indents of the section, oldest first up to their required, the rest to the latest;
 *   to order = the order × section figure, given to each indent up to its own lines not yet ordered, less what was
 *              received on it beyond its orders, then the order's other receipts of the section from the oldest indent;
 *   not indented = the BOM of orders without an issued indent, one row per section + note (no order named).
 */
export function positionByIndent(lines: PosIndentLine[], bom: PosBomLine[], received: PosReceived[]): { rows: PosIndentRow[]; sections: PosIndentSection[]; totals: PosTotals } {
  const base = purchasePosition(lines, bom, received);
  type Part = PosIndentRow & { indentNo: string };
  type Grp = { sectionKey: string; label: string | null; parts: Map<string, Part>; recFree: number; bomKg: number; notes: Set<string> };
  const groups = new Map<string, Grp>();
  const grp = (orderId: number, sectionKey: string, label: string | null): Grp => {
    const k = `${orderId}|${up(sectionKey)}`;
    let g = groups.get(k);
    if (!g) {
      g = { sectionKey: up(sectionKey), label: null, parts: new Map(), recFree: 0, bomKg: 0, notes: new Set() };
      groups.set(k, g);
    }
    if (!g.label && label) g.label = label;
    return g;
  };
  const part = (g: Grp, indentNo: string, status: string): Part => {
    let p = g.parts.get(indentNo);
    if (!p) {
      p = { indentNo, indentStatus: status, sectionKey: g.sectionKey, label: g.sectionKey, requiredKg: 0, orderedKg: 0, poRefs: [], receivedKg: 0, toOrderKg: 0, notIndentedKg: 0, notIndentedNote: null, legacyKg: 0 };
      g.parts.set(indentNo, p);
    }
    return p;
  };
  for (const l of lines) {
    const p = part(grp(l.orderId, l.sectionKey, l.sectionLabel), l.indentNo, l.indentStatus);
    if (l.indentStatus === 'LEGACY') {
      p.legacyKg += l.wtKg;
      continue;
    }
    p.requiredKg += l.wtKg;
    p.orderedKg += l.orderedKg;
    if (l.poRef && !p.poRefs.includes(l.poRef)) p.poRefs.push(l.poRef);
  }
  for (const b of bom) {
    const g = grp(b.orderId, b.sectionKey, b.sectionLabel);
    g.bomKg += b.kg;
    if (b.note) g.notes.add(b.note);
  }
  for (const x of received) {
    const g = grp(x.orderId, x.sectionKey, x.sectionLabel);
    const p = x.indentNo ? g.parts.get(x.indentNo) : undefined;
    if (p) p.receivedKg += x.kg;
    else g.recFree += x.kg;
  }

  const rows: PosIndentRow[] = [];
  const notIndented = new Map<string, PosIndentRow>();
  for (const g of groups.values()) {
    const label = g.label || g.sectionKey;
    const parts = [...g.parts.values()].sort((a, b) => byIndentNo(a.indentNo, b.indentNo));
    const live = parts.filter((p) => p.indentStatus !== 'LEGACY');
    // Received without a known indent: the issued indents oldest first up to their required, the rest to the latest
    // (a legacy-only group keeps it on its legacy indent; no indent at all = the section's not-indented row).
    let free = g.recFree;
    const takers = live.length ? live : parts;
    for (const p of takers) {
      if (free <= 0) break;
      const give = Math.min(Math.max(0, p.requiredKg - p.receivedKg), free);
      p.receivedKg += give;
      free -= give;
    }
    if (free > 0 && takers.length) {
      takers[takers.length - 1].receivedKg += free;
      free = 0;
    }
    // To order = the order × section figure of purchasePosition, split over the issued indents (never above an indent's
    // own lines not yet ordered: that figure is never above their sum).
    const R = live.reduce((t, p) => t + p.requiredKg, 0);
    const O = live.reduce((t, p) => t + p.orderedKg, 0);
    const Rc = parts.reduce((t, p) => t + p.receivedKg, 0);
    const T = Math.max(0, R - Math.max(O, Rc));
    const open = live.map((p) => Math.max(0, p.requiredKg - p.orderedKg));
    let cut = Math.max(0, open.reduce((t, u) => t + u, 0) - T);
    const ded = live.map((p, i) => {
      const d = Math.min(open[i], Math.max(0, p.receivedKg - p.orderedKg), cut);
      cut -= d;
      return d;
    });
    for (let i = 0; i < live.length && cut > 0; i++) {
      const d = Math.min(open[i] - ded[i], cut);
      ded[i] += d;
      cut -= d;
    }
    live.forEach((p, i) => (p.toOrderKg = open[i] - ded[i]));
    for (const p of parts) rows.push({ ...p, label });
    if (g.bomKg > 0 || free > 0) {
      const note = g.notes.size ? [...g.notes].sort().join(', ') : null;
      const k = `${g.sectionKey}|${note ?? ''}`;
      const n = notIndented.get(k) ?? { indentNo: null, indentStatus: null, sectionKey: g.sectionKey, label, requiredKg: 0, orderedKg: 0, poRefs: [], receivedKg: 0, toOrderKg: 0, notIndentedKg: 0, notIndentedNote: note, legacyKg: 0 };
      n.notIndentedKg += g.bomKg;
      n.receivedKg += free;
      notIndented.set(k, n);
    }
  }
  rows.push(...notIndented.values());
  rows.sort((x, y) => y.toOrderKg - x.toOrderKg || y.notIndentedKg - x.notIndentedKg || y.requiredKg - x.requiredKg || byIndentNo(x.indentNo ?? '~', y.indentNo ?? '~') || x.label.localeCompare(y.label));

  const indentsOf = new Map<string, Set<string>>();
  for (const x of rows) if (x.indentNo && x.requiredKg > 0) indentsOf.set(x.sectionKey, (indentsOf.get(x.sectionKey) ?? new Set<string>()).add(x.indentNo));
  return {
    rows: rows.map((x) => ({ ...x, requiredKg: r(x.requiredKg), orderedKg: r(x.orderedKg), receivedKg: r(x.receivedKg), toOrderKg: r(x.toOrderKg), notIndentedKg: r(x.notIndentedKg), legacyKg: r(x.legacyKg) })),
    sections: base.sections.map(({ orders, ...s }) => {
      void orders;
      return { ...s, indents: indentsOf.get(s.sectionKey)?.size ?? 0 };
    }),
    totals: base.totals,
  };
}
