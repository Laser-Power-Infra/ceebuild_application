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
