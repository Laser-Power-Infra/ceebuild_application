/**
 * BOM backfill (Puja 06-12-2026: "there should not be any order without a bom if an old order exists without a bom
 * please update bom on the backend along with its indent same will be useful for backward mapping").
 * Every order (live, closed, supply history, legacy; Cancelled skipped) without a BOM upload gets a DRAFT BOM from the
 * first source that gives pieces: planning register lines > the docket's confirmed quotation item BOMs > Tally sales
 * lines mapped to the order (no marks, no lengths – never invented). Then an indent when the order has none:
 * register LEGACY indents (sale effected / closed), else one LEGACY LG-<order>-BOM (one line per section), and for a
 * live order without a sale a DRAFT indent from the draft pieces (Puja: "non validated bom and indent is ok for backward
 * mapping"); never issued. LEGACY indent lines then get the old cycle closed: PO -> received -> assigned -> sold.
 * Pure rules; the loader is src/modules/maintenance/server/jobBomBackfill.ts (Maintenance job BOM_BACKFILL_0612).
 */
import { legacyBars } from './legacyIndent';

export type BomSource = 'REGISTER' | 'QUOTATION' | 'TALLY_SALES';
export const BOM_SOURCE_ORDER: BomSource[] = ['REGISTER', 'QUOTATION', 'TALLY_SALES'];
export const BOM_SOURCE_LABEL: Record<BomSource, string> = {
  REGISTER: 'Planning register',
  QUOTATION: 'Quotation item BOM',
  TALLY_SALES: 'Tally sales (no marks)',
};
export const TALLY_BOM_SOURCE = 'TALLY_SALES';
export const TALLY_BOM_FILE = 'From Tally sales invoices – no marks (backward record)';
export const TALLY_PIECE_ISSUE = 'No mark / drawing – from Tally invoice; replace with the real BOM when found';
export const NO_SOURCE_NOTE = 'No BOM source – BOM needed';
export const LEGACY_BOM_INDENT_NOTE = 'Backward record from BOM';
export const DRAFT_BOM_STATUS = 'Draft – not validated (backward mapping)';

/** First source (in the fixed order) that gives pieces, else null. */
export function pickBomSource(has: Partial<Record<BomSource, boolean>>): BomSource | null {
  return BOM_SOURCE_ORDER.find((s) => has[s]) ?? null;
}

export type OrderKind = 'LIVE' | 'CLOSED' | 'SUPPLY_HISTORY' | 'CANCELLED';

/** Order kind from cancel_status: CANCELLED is skipped; SUPPLY_HISTORY; any other close (superseded / short-closed) = CLOSED. */
export function orderKind(cancelStatus: string | null | undefined): OrderKind {
  const s = String(cancelStatus ?? '').trim().toUpperCase();
  if (!s) return 'LIVE';
  if (s === 'CANCELLED') return 'CANCELLED';
  if (s === 'SUPPLY_HISTORY') return 'SUPPLY_HISTORY';
  return 'CLOSED';
}

export type IndentPlanKind = 'LEGACY_REGISTER' | 'LEGACY_BOM' | 'DRAFT_FROM_BOM' | 'HAS_INDENT' | 'NONE';

/**
 * Indent for a backfilled BOM. An order that already has an indent keeps it. Sale effected / closed / supply history =
 * a LEGACY record: from the register when the BOM came from it (and the register has indent nos.), else LG-<order>-BOM.
 * A live order with no sale = a DRAFT indent from the draft BOM pieces (never issued).
 */
export function indentPlanKind(o: { hasIndent: boolean; kind: OrderKind; sold: boolean; source: BomSource | null; registerIndentable: boolean }): IndentPlanKind {
  if (!o.source || o.kind === 'CANCELLED') return 'NONE';
  if (o.hasIndent) return 'HAS_INDENT';
  const legacy = o.sold || o.kind === 'CLOSED' || o.kind === 'SUPPLY_HISTORY';
  if (!legacy) return 'DRAFT_FROM_BOM';
  return o.source === 'REGISTER' && o.registerIndentable ? 'LEGACY_REGISTER' : 'LEGACY_BOM';
}

// ---------------------------------------------------------------- Tally sales -> pieces

export interface TallySaleLine {
  itemName: string | null;
  qty: number | null;
  uom: string | null;
  /** Share of the voucher line booked to the order (tl_order_links.share). */
  share: number;
  voucherNo: string | null;
  voucherDate: string | null;
}

export interface BackfillPiece {
  rowNo: number;
  markNo: string | null;
  description: string;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  kgPerM: number | null;
  unitWtKg: number | null;
  totalWtKg: number | null;
  issues: string;
  raw: Record<string, unknown>;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const unitOf = (uom: string | null | undefined) => String(uom ?? '').toUpperCase().replace(/[^A-Z]/g, '');
/** Billed kg of a Tally line: KG as is, MT × 1000, quintal × 100; any other unit = null (not a weight). */
export function billedKg(qty: number | null, uom: string | null | undefined): number | null {
  if (qty === null || !Number.isFinite(qty)) return null;
  const u = unitOf(uom);
  if (/^(KG|KGS|KILOGRAMS?)$/.test(u)) return qty;
  if (/^(MT|MTS|TON|TONS|TONNE|TONNES)$/.test(u)) return qty * 1000;
  if (/^(QTL|QUINTALS?)$/.test(u)) return qty * 100;
  return null;
}
/** A count unit (Nos / Pcs / Set): the billed qty is a piece count. */
export const isCountUnit = (uom: string | null | undefined) => /^(NO|NOS|NUMBERS?|PC|PCS|PIECES?|SET|SETS|EA|EACH|UNITS?)$/.test(unitOf(uom));

/**
 * One piece per Tally item (lines of all mapped invoices added up, shares applied, in the billed unit). Section only
 * when the item text carries a size (sectionOf), never guessed; kg = billed kg; qty = billed qty when the unit is a
 * count, else none. No marks, no lengths. Every piece carries TALLY_PIECE_ISSUE.
 */
export function tallyPieces(lines: TallySaleLine[], sectionOf: (item: string) => { section: string; sectionKey: string } | null, kgPerMOf: (sectionKey: string) => number | null): BackfillPiece[] {
  const by = new Map<string, { item: string; uom: string; qty: number; qtyKnown: boolean; kg: number; kgKnown: boolean; vouchers: Set<string> }>();
  for (const l of lines) {
    const item = String(l.itemName ?? '').trim();
    if (!item) continue;
    const uom = unitOf(l.uom);
    const k = `${item.toUpperCase()}|${uom}`;
    const g = by.get(k) ?? { item, uom: String(l.uom ?? '').trim(), qty: 0, qtyKnown: true, kg: 0, kgKnown: true, vouchers: new Set<string>() };
    const share = Number.isFinite(l.share) ? l.share : 1;
    if (l.qty === null) g.qtyKnown = false;
    else g.qty += l.qty * share;
    const kg = billedKg(l.qty, l.uom);
    if (kg === null) g.kgKnown = false;
    else g.kg += kg * share;
    if (l.voucherNo) g.vouchers.add(`${l.voucherNo}${l.voucherDate ? ` ${l.voucherDate}` : ''}`);
    by.set(k, g);
  }
  let rowNo = 0;
  return [...by.values()].map((g) => {
    const sec = sectionOf(g.item);
    const kgPerM = sec ? kgPerMOf(sec.sectionKey) : null;
    const qty = g.qtyKnown ? r3(g.qty) : null;
    return {
      rowNo: ++rowNo,
      markNo: null,
      description: g.item,
      section: sec?.section ?? null,
      sectionKey: sec?.sectionKey ?? null,
      lengthMm: null,
      qtyPerSet: null,
      sets: null,
      totalQty: isCountUnit(g.uom) ? qty : null,
      kgPerM,
      unitWtKg: null,
      totalWtKg: g.kgKnown && g.kg > 0 ? r3(g.kg) : null,
      issues: TALLY_PIECE_ISSUE,
      raw: { source: TALLY_BOM_SOURCE, tallyItem: g.item, billedQty: qty, billedUom: g.uom || null, invoices: [...g.vouchers].slice(0, 50) },
    };
  });
}

// ---------------------------------------------------------------- LG-<order>-BOM lines

export interface BomIndentPiece {
  sectionKey: string | null;
  section: string | null;
  lengthMm: number | null;
  totalQty: number | null;
  totalWtKg: number | null;
  kgPerM: number | null;
}

export interface BomIndentLine {
  sectionKey: string;
  sectionLabel: string | null;
  kg: number | null;
  kgPerM: number | null;
  /** 0 = not known ("–"). */
  bars: number;
  barLengthMm: number;
  note: string;
}

/** Key of the line for pieces without a section (generic Tally item): "size pending". */
export const SIZE_PENDING_KEY = 'SIZE-PENDING';

/** App indent no. of the backward record. */
export const bomIndentNo = (orderId: number) => `LG-${orderId}-BOM`;

/**
 * One line per section: kg = sum of piece kg (a piece without kg but with length × qty × kg/m counts that), bars only
 * when every piece of the section has a length (weight / (standard bar × kg/m) rounded up), else 0 = "–".
 */
export function bomIndentLines(pieces: BomIndentPiece[], kgPerMOf: (sectionKey: string) => number | null, stdBarMm: number): BomIndentLine[] {
  const by = new Map<string, { label: string | null; kg: number; kgKnown: boolean; lengths: boolean; kgPerM: number | null }>();
  for (const p of pieces) {
    const key = (p.sectionKey ?? '').trim() || SIZE_PENDING_KEY;
    const kgPerM = key === SIZE_PENDING_KEY ? null : (p.kgPerM && p.kgPerM > 0 ? p.kgPerM : kgPerMOf(key));
    const g = by.get(key) ?? { label: key === SIZE_PENDING_KEY ? 'Steel – size pending' : p.section, kg: 0, kgKnown: false, lengths: true, kgPerM };
    const kg = p.totalWtKg !== null && p.totalWtKg > 0 ? p.totalWtKg : kgPerM && p.lengthMm && p.totalQty ? (kgPerM * p.lengthMm * p.totalQty) / 1000 : null;
    if (kg !== null) {
      g.kg += kg;
      g.kgKnown = true;
    }
    if (!p.lengthMm || p.lengthMm <= 0) g.lengths = false;
    if (g.kgPerM === null && kgPerM) g.kgPerM = kgPerM;
    by.set(key, g);
  }
  return [...by.entries()].map(([key, g]) => {
    const kg = g.kgKnown ? r3(g.kg) : null;
    const b = g.lengths && key !== SIZE_PENDING_KEY ? legacyBars({ kg, kgPerM: g.kgPerM, registerLenMm: null, pieceLenMm: null, stdBarMm }) : { bars: 0, barLengthMm: stdBarMm };
    return { sectionKey: key, sectionLabel: g.label, kg, kgPerM: g.kgPerM, bars: b.bars, barLengthMm: b.barLengthMm, note: LEGACY_BOM_INDENT_NOTE };
  });
}

// ---------------------------------------------------------------- register lines without an order

/**
 * PO key -> order id for register lines with no order yet: the order's own PO key and its saved Tally refs (aliases).
 * A key that points to two orders is ambiguous and left out (listed by the caller).
 */
export function poKeyIndex(orders: { id: number; poKey: string }[], aliases: { orderId: number; key: string }[]): { index: Map<string, number>; ambiguous: Set<string> } {
  const seen = new Map<string, Set<number>>();
  const add = (k: string, id: number) => {
    if (!k) return;
    seen.set(k, (seen.get(k) ?? new Set()).add(id));
  };
  for (const o of orders) add(o.poKey, o.id);
  for (const a of aliases) add(a.key, a.orderId);
  const index = new Map<string, number>();
  const ambiguous = new Set<string>();
  for (const [k, ids] of seen) {
    if (ids.size === 1) index.set(k, [...ids][0]);
    else ambiguous.add(k);
  }
  return { index, ambiguous };
}

// ---------------------------------------------------------------- DRAFT indent of a live order (draft BOM)

export interface DraftIndentLine {
  sectionKey: string;
  sectionLabel: string | null;
  /** Piece length rounded up to the supplier length step (no own cutting margin). */
  barLengthMm: number;
  lineType: 'CUSTOM' | 'OVERLENGTH';
  forMark: string | null;
  bars: number;
  kgPerM: number | null;
  wtKg: number | null;
}

/**
 * Puja 06-12-2026 ("non validated bom and indent is ok for backward mapping"): a live order's DRAFT indent straight
 * from the draft BOM pieces – one line per section + length, one piece per bar, bar = piece length rounded up to the
 * step (plan settings supplier step, 10 mm); a piece longer than the max bar stays one full-length piece (OVERLENGTH).
 * Pieces without section / length / whole qty are left out and returned with the reason.
 */
export function draftIndentLines(
  pieces: { markNo: string | null; sectionKey: string | null; section: string | null; lengthMm: number | null; totalQty: number | null; kgPerM: number | null }[],
  kgPerMOf: (sectionKey: string) => number | null,
  o: { stepMm: number; maxBarMm: number },
): { lines: DraftIndentLine[]; skipped: { mark: string | null; reason: string }[] } {
  const by = new Map<string, DraftIndentLine & { marks: Set<string> }>();
  const skipped: { mark: string | null; reason: string }[] = [];
  const step = o.stepMm > 0 ? o.stepMm : 1;
  for (const p of pieces) {
    const key = (p.sectionKey ?? '').trim();
    if (!key) {
      skipped.push({ mark: p.markNo, reason: 'No section' });
      continue;
    }
    if (!p.lengthMm || p.lengthMm <= 0) {
      skipped.push({ mark: p.markNo, reason: 'No length' });
      continue;
    }
    if (p.totalQty === null || !(p.totalQty > 0) || Math.abs(p.totalQty - Math.round(p.totalQty)) > 1e-6) {
      skipped.push({ mark: p.markNo, reason: 'No whole qty' });
      continue;
    }
    const bar = Math.ceil(p.lengthMm / step - 1e-9) * step;
    const kgPerM = p.kgPerM && p.kgPerM > 0 ? p.kgPerM : kgPerMOf(key);
    const k = `${key}|${bar}`;
    const g = by.get(k) ?? { sectionKey: key, sectionLabel: p.section, barLengthMm: bar, lineType: bar > o.maxBarMm ? ('OVERLENGTH' as const) : ('CUSTOM' as const), forMark: null, bars: 0, kgPerM, wtKg: null, marks: new Set<string>() };
    g.bars += Math.round(p.totalQty);
    if (p.markNo) g.marks.add(p.markNo.trim().toUpperCase());
    by.set(k, g);
  }
  const lines = [...by.values()].map(({ marks, ...l }) => ({ ...l, forMark: marks.size ? [...marks].join(', ').slice(0, 200) : null, wtKg: l.kgPerM ? r3((l.bars * l.barLengthMm * l.kgPerM) / 1000) : null }));
  return { lines, skipped };
}

// ---------------------------------------------------------------- legacy cycle: indent line -> PO -> assigned -> sold

export interface CycleLineIn {
  indentLineId: number;
  indentId: number;
  registerLineId: number | null;
  mark: string | null;
  sectionKey: string;
  /** Assigned kg = the line's kg (the mark's requirement). */
  kg: number;
  poRef: string | null;
  supplier: string | null;
}

export interface CyclePurchase {
  id: string;
  voucherNo: string | null;
  date: string;
  party: string | null;
  orderRef: string | null;
  rate: number | null;
  kg: number;
  /** Section keys the line covers: from its item name, else tally_voucher_size. */
  sectionKeys: string[];
}

export type PoStatus = 'PO_MAPPED' | 'PO_FROM_REGISTER' | 'PO_TO_CONFIRM' | 'OLD_STOCK';
export const PO_STATUS_LABEL: Record<PoStatus, string> = {
  PO_MAPPED: 'PO mapped (Tally purchase)',
  PO_FROM_REGISTER: 'PO from the register – Tally purchase not found',
  PO_TO_CONFIRM: 'PO to confirm',
  OLD_STOCK: 'From old stock / PO not found',
};

export interface CycleLineOut extends CycleLineIn {
  poStatus: PoStatus;
  /** Set on the indent line when it had no PO (one clear Tally purchase). */
  newPo: { supplier: string | null; ref: string; rate: number | null; date: string } | null;
  purchaseIds: string[];
  candidates: { id: string; voucherNo: string | null; date: string; party: string | null; kg: number; orderRef: string | null }[];
  receivedKg: number;
  soldKg: number;
  salesIds: string[];
  status: 'CLOSED' | 'OPEN' | 'PO_TO_CONFIRM';
  note: string;
}

const within = (a: number, b: number, tolPct: number) => Math.abs(a - b) <= (Math.max(Math.abs(a), Math.abs(b)) * tolPct) / 100 + 1e-6;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * PO of each LEGACY indent line of ONE order (rules in order, never a pick between several):
 *  1. the PO no. on the line (register / Power BI) confirmed by Tally purchases with that PO no. and the section –
 *     received = the purchases' kg shared over the order's lines of that PO + section by kg (never above the line kg);
 *     PO no. but no Tally purchase = PO_FROM_REGISTER, nothing received;
 *  2. no PO no.: Tally purchases of the section dated within poWaitDays before the order's first sale, kg within
 *     qtyTolPct of the order's kg of that section – one = PO_MAPPED (set on the line), several = PO_TO_CONFIRM;
 *  3. none = OLD_STOCK ("From old stock / PO not found").
 * Then the order's Tally sales kg goes out FIFO by voucher date over the lines (assigned kg); a line is CLOSED when
 * sold ≈ assigned (qtyTolPct), else OPEN; PO_TO_CONFIRM stays so until confirmed.
 * = mapCyclePo (steps 1–2) + fifoSales (step 3) + finishCycleLine; the parts are used on their own by the cycle
 * extension after each Tally load (src/lib/legacy/legacyCycle.ts, rule 243).
 */
export function mapOrderCycle(
  lines: CycleLineIn[],
  purchases: CyclePurchase[],
  sales: { id: string; date: string; kg: number }[],
  o: { firstSaleDate: string | null; poWaitDays: number; qtyTolPct: number; poKey: (s: string | null | undefined) => string },
): CycleLineOut[] {
  const out = mapCyclePo(lines, purchases, o);
  const sold = fifoSales(out.map((l) => l.kg), sales);
  out.forEach((l, i) => {
    l.soldKg = sold[i].soldKg;
    l.salesIds = sold[i].salesIds;
    finishCycleLine(l, o.qtyTolPct);
  });
  return out;
}

/** Steps 1–2 of mapOrderCycle: the PO side of each line (sold 0, status OPEN, note = the PO note only). */
export function mapCyclePo(
  lines: CycleLineIn[],
  purchases: CyclePurchase[],
  o: { firstSaleDate: string | null; poWaitDays: number; qtyTolPct: number; poKey: (s: string | null | undefined) => string },
): CycleLineOut[] {
  const out: CycleLineOut[] = lines.map((l) => ({ ...l, poStatus: 'OLD_STOCK' as PoStatus, newPo: null, purchaseIds: [], candidates: [], receivedKg: 0, soldKg: 0, salesIds: [], status: 'OPEN' as const, note: '' }));
  const sec = (p: CyclePurchase, k: string) => p.sectionKeys.some((x) => x.toUpperCase() === k.toUpperCase());
  // 1. PO no. on the line
  const byPo = new Map<string, CycleLineOut[]>();
  for (const l of out)
    if (l.poRef && o.poKey(l.poRef)) {
      const k = `${o.poKey(l.poRef)}|${l.sectionKey.toUpperCase()}`;
      byPo.set(k, [...(byPo.get(k) ?? []), l]);
    }
  for (const [k, ls] of byPo) {
    const [pk, sk] = k.split('|');
    const ps = purchases.filter((p) => o.poKey(p.orderRef) === pk && sec(p, sk));
    const total = ls.reduce((a, l) => a + l.kg, 0);
    const bought = ps.reduce((a, p) => a + p.kg, 0);
    for (const l of ls) {
      if (ps.length) {
        l.poStatus = 'PO_MAPPED';
        l.purchaseIds = ps.map((p) => p.id);
        l.receivedKg = r3(Math.min(l.kg, total > 0 ? (bought * l.kg) / total : 0));
        l.note = `PO ${l.poRef}: Tally purchase ${ps.map((p) => p.voucherNo ?? p.id).join(', ')}`;
      } else {
        l.poStatus = 'PO_FROM_REGISTER';
        l.note = `PO ${l.poRef} from the register – no Tally purchase with this PO no. and section`;
      }
    }
  }
  // 2. no PO no.: same section, before the first sale, kg within tolerance
  const bySec = new Map<string, CycleLineOut[]>();
  for (const l of out) if (!(l.poRef && o.poKey(l.poRef))) bySec.set(l.sectionKey.toUpperCase(), [...(bySec.get(l.sectionKey.toUpperCase()) ?? []), l]);
  for (const [sk, ls] of bySec) {
    const total = ls.reduce((a, l) => a + l.kg, 0);
    const first = o.firstSaleDate;
    const cands = first
      ? purchases.filter((p) => {
          const d = daysBetween(p.date, first);
          return sec(p, sk) && d >= 0 && d <= o.poWaitDays && total > 0 && within(p.kg, total, o.qtyTolPct);
        })
      : [];
    for (const l of ls) {
      if (cands.length === 1) {
        const p = cands[0];
        l.poStatus = 'PO_MAPPED';
        l.purchaseIds = [p.id];
        l.newPo = { supplier: p.party, ref: p.orderRef ?? p.voucherNo ?? p.id, rate: p.rate, date: p.date };
        l.receivedKg = r3(Math.min(l.kg, (p.kg * l.kg) / total));
        l.note = `Tally purchase ${p.voucherNo ?? p.id} ${p.date} – same section, ${daysBetween(p.date, first!)} days before the first sale, kg within ${o.qtyTolPct} %`;
      } else if (cands.length > 1) {
        l.poStatus = 'PO_TO_CONFIRM';
        l.candidates = cands.map((p) => ({ id: p.id, voucherNo: p.voucherNo, date: p.date, party: p.party, kg: p.kg, orderRef: p.orderRef }));
        l.note = `${cands.length} Tally purchases fit – confirm which one`;
      } else {
        l.poStatus = 'OLD_STOCK';
        l.note = first ? 'From old stock / PO not found' : 'From old stock / PO not found (no sale date)';
      }
    }
  }
  return out;
}

/** Step 3: the order's Tally sales kg FIFO by voucher date over the lines' assigned kg (in the order given). */
export function fifoSales(kgs: number[], sales: { id: string; date: string; kg: number }[]): { soldKg: number; salesIds: string[] }[] {
  const q = [...sales].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).map((s) => ({ ...s, left: s.kg }));
  let i = 0;
  return kgs.map((kg) => {
    let need = kg;
    let sold = 0;
    const ids: string[] = [];
    while (need > 1e-6 && i < q.length) {
      const take = Math.min(need, q[i].left);
      if (take > 0) {
        sold += take;
        if (!ids.includes(q[i].id)) ids.push(q[i].id);
      }
      need -= take;
      q[i].left -= take;
      if (q[i].left <= 1e-6) i++;
    }
    return { soldKg: r3(sold), salesIds: ids };
  });
}

/** Status + note of a line from its PO side and sold kg: CLOSED when sold ≈ assigned, PO_TO_CONFIRM stays, else OPEN. */
export function finishCycleLine(l: CycleLineOut, qtyTolPct: number): CycleLineOut {
  l.status = l.poStatus === 'PO_TO_CONFIRM' ? 'PO_TO_CONFIRM' : within(l.soldKg, l.kg, qtyTolPct) ? 'CLOSED' : 'OPEN';
  if (l.status === 'OPEN') l.note = `${l.note}${l.note ? '; ' : ''}${r3(l.kg - l.soldKg)} kg not sold`;
  return l;
}

/** Sold kg of a line is complete (sold ≈ assigned within qtyTolPct). */
export const cycleSoldDone = (soldKg: number, assignedKg: number, qtyTolPct: number) => within(soldKg, assignedKg, qtyTolPct);

/** Cycle of an order: CLOSED when purchased ≈ assigned ≈ sold (qtyTolPct), else the gap in words (never scrap). */
export function cycleStatus(t: { purchasedKg: number; assignedKg: number; soldKg: number }, qtyTolPct: number): { status: 'CLOSED' | 'OPEN'; gap: string } {
  const { purchasedKg: p, assignedKg: a, soldKg: s } = t;
  if (within(p, a, qtyTolPct) && within(a, s, qtyTolPct)) return { status: 'CLOSED', gap: '' };
  const parts: string[] = [];
  if (p > s && !within(p, s, qtyTolPct)) parts.push(`${r3(p - s)} kg bought not sold = accumulated stock (no scrap from old work)`);
  if (s > p && !within(p, s, qtyTolPct)) parts.push(`${r3(s - p)} kg sold more than bought = from old stock`);
  if (a > s && !within(a, s, qtyTolPct)) parts.push(`${r3(a - s)} kg assigned not sold`);
  return { status: 'OPEN', gap: parts.join('; ') || 'Within tolerance on two of three' };
}
