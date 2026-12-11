// Open need of an order's BOM pieces – ONE netting for "Assign to order" (/stock/assign), "Auto-assign free stock",
// the Home tile "Can start now from stock" (open-stock match) and the RM indent's stock-first step (Puja 11-12-2026:
// "Assign to order offers dispatched / closed orders and gross BOM qty"). Pure and client-safe – tests/openNeed.test.ts;
// the data side is src/modules/production/server/openNeed.ts.
//
// Orders: only live ones – no cancel status (cancelled / superseded / short-closed / closed / supply history), a
// derived status outside CLOSED_STATUSES, never "Dispatched" / "Billed" (fully supplied), and no "balance moved to"
// order (replaced_by_order_id); a part-dispatched order counts only its undispatched balance.
//
// Per BOM line, in BOM order per order + mark (a mark's counts go against its lines in order, never below 0):
//   BOM pcs
//   − dispatched   pieces supplied (packing lists of dispatches + legacy supply records; an order with only an
//                  order-level dispatch kg and no mark-wise record: pro rata to the kg dispatched – "Assumed")
//   − ready        pieces made for the order and not dispatched: made = the higher of the cutting entries and the
//                  supplied pieces (pieces supplied were made – one count, never twice)
//   − in process   pieces still to cut on open production cards + cutting jobs on reserved / received bars
//   − allocated    store bars already reserved to the order, not yet cut (approved stock assign / allocation, bars kept
//                  for its issued indent) – the pieces they yield (first fit, longest first, kerf between cuts)
//   − pending      pieces of stock allocations and stock-assign requests waiting for Puja (any stock row)
//   − on indent    pieces of issued indent lines not yet received – shown apart; stock is offered against them only
//                  with the "replace indent" tick
//   = OPEN (≤ 0 = "No open need": the order is not offered)

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Mark key of every count: upper(btrim(mark_no)) – the same as cutPiecesByMark. */
export const needMarkKey = (m: string | null | undefined) => String(m ?? '').trim().toUpperCase();
/** `${orderId}|${MARK}` */
export const orderMarkKey = (orderId: number, mark: string | null | undefined) => `${orderId}|${needMarkKey(mark)}`;

// ------------------------------------------------------------------ orders

export interface OrderOpenState {
  cancelStatus: string | null;
  /** Derived order status (orders STATUS_SQL). */
  status: string | null;
  /** PO no. of the order the balance was moved to / that supersedes this one (replaced_by_order_id). */
  replacedByPo?: string | null;
}

/** Fully supplied statuses: no open quantity whatever the BOM says. */
export const SUPPLIED_STATUSES: readonly string[] = ['Dispatched', 'Billed'];

/**
 * Whether the order can have open need at all; `why` = why not (shown under "Not offered"). `closed` = the closed
 * statuses (CLOSED_STATUSES of src/modules/orders/columns.ts, passed in so this module stays pure).
 */
export function orderEligibility(o: OrderOpenState, closed: readonly string[]): { ok: boolean; why: string | null } {
  const cs = String(o.cancelStatus ?? '').trim();
  if (cs) return { ok: false, why: cs === 'SUPERSEDED' ? `Superseded${o.replacedByPo ? ` by PO ${o.replacedByPo}` : ''}` : `Order ${cs.toLowerCase().replace(/_/g, ' ')}` };
  if (o.replacedByPo) return { ok: false, why: `Balance moved to PO ${o.replacedByPo}` };
  const st = String(o.status ?? '').trim();
  if (st && closed.includes(st)) return { ok: false, why: `Order ${st}` };
  if (SUPPLIED_STATUSES.includes(st)) return { ok: false, why: `Order ${st} (fully supplied)` };
  return { ok: true, why: null };
}

// ------------------------------------------------------------------ supplied pieces

/** One supply record row (suppliedSourcesByMark): APP = packing lists of dispatches, LEGACY_* = old supply records. */
export interface SuppliedRow {
  orderId: number;
  /** upper(btrim(mark_no)) */
  mark: string;
  pieces: number;
  source: string;
}

/**
 * Pieces supplied per order + mark: app dispatch records (packing lists of dispatches) + the highest of the legacy
 * records (supplied_trace, order_mark_supply SUPPLIED rows – they describe the same old supply, never added together).
 * `markWise` = orders with at least one mark-wise record, a 0-pcs row too (e.g. only short supply recorded) – no pro
 * rata for them.
 */
export function combineSupplied(rows: SuppliedRow[]): { byMark: Map<string, number>; markWise: Set<number> } {
  const app = new Map<string, number>();
  const legacy = new Map<string, Map<string, number>>();
  const markWise = new Set<number>();
  for (const r of rows) {
    const pcs = Math.max(0, Math.floor(Number(r.pieces) || 0));
    if (!needMarkKey(r.mark)) continue;
    markWise.add(r.orderId);
    if (!pcs) continue;
    const k = orderMarkKey(r.orderId, r.mark);
    if (r.source === 'APP') app.set(k, (app.get(k) ?? 0) + pcs);
    else {
      const m = legacy.get(k) ?? new Map<string, number>();
      m.set(r.source, (m.get(r.source) ?? 0) + pcs);
      legacy.set(k, m);
    }
  }
  const byMark = new Map<string, number>();
  for (const k of new Set([...app.keys(), ...legacy.keys()])) byMark.set(k, (app.get(k) ?? 0) + Math.max(0, ...[...(legacy.get(k)?.values() ?? [])]));
  return { byMark, markWise };
}

/** Share of the order supplied by weight (order-level dispatch / Tally kg ÷ BOM kg), 0..1; null = nothing to go on. */
export function proRataShare(dispKg: number | null | undefined, bomKg: number | null | undefined): number | null {
  const d = Number(dispKg) || 0;
  const b = Number(bomKg) || 0;
  if (d <= 0 || b <= 0) return null;
  return Math.min(1, d / b);
}

export interface MadeOfMark {
  /** Pieces made for the order: the higher of the cutting entries and the pieces supplied (one count, never twice). */
  made: number;
  supplied: number;
  cut: number;
  /** Supplied pieces are the pro rata assumption. */
  assumed: boolean;
}

/**
 * Pieces made per order + mark – the one count of the open need and the RM indent ("already cut / supplied"):
 * made = max(cut, supplied); an order in `proRata` (no mark-wise supply record) has supplied = ⌊BOM qty of the mark ×
 * share⌋ ("Assumed"). Keys = orderMarkKey.
 */
export function madeByMark(cut: Map<string, number>, supplied: Map<string, number>, proRata: Map<number, number>, bomOfMark: Map<string, number>): Map<string, MadeOfMark> {
  const out = new Map<string, MadeOfMark>();
  for (const k of new Set([...cut.keys(), ...supplied.keys(), ...bomOfMark.keys()])) {
    const orderId = Number(k.split('|')[0]);
    const c = Math.max(0, Math.floor(cut.get(k) ?? 0));
    let s = Math.max(0, Math.floor(supplied.get(k) ?? 0));
    let assumed = false;
    const share = proRata.get(orderId);
    if (!supplied.has(k) && share !== undefined && share > 0) {
      s = Math.floor((bomOfMark.get(k) ?? 0) * share + 1e-9);
      assumed = s > 0;
    }
    out.set(k, { made: Math.max(c, s), supplied: s, cut: c, assumed });
  }
  return out;
}

// ------------------------------------------------------------------ supplied, for every planning consumer
// Rule 235 extended (Puja 11-12-2026, OZ26826-003: 13 marks recorded SUPPLIED in order_mark_supply, M1 / M2 / A1-KIT /
// A1-KIT2 / K1 SHORT_SUPPLY): the production plan (cutting jobs), the daily plan / draft cards, the receipt plan and the
// cutting optimizer input (openDemand), the machine plan, the RM lot AUTO allocation, stock first (plan reduce) and the
// RM indent all net the pieces already supplied – the same total as Assign to order (madeByMark: made = max(cut,
// supplied)). Each consumer already subtracts the pieces cut in the app its own way (cutting entries, kept jobs,
// reserved bars), so what it nets on top is the supplied pieces the cutting entries do not account for. SHORT_SUPPLY
// rows are never supplied – owed pieces stay open. An order without supply records nets nothing (unchanged).

/** Supplied pieces not accounted for by the app's cutting entries, per order + mark (orderMarkKey): made − cut, > 0 only. */
export function suppliedBeyondCut(made: Map<string, MadeOfMark>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [k, m] of made) {
    const n = Math.max(0, Math.floor(m.made) - Math.floor(m.cut));
    if (n > 0) out.set(k, n);
  }
  return out;
}

export interface SupplyLineIn {
  orderId: number;
  markNo: string | null | undefined;
  /** Pieces still open on the line before supply (BOM qty, or what the consumer's earlier counts left). */
  qty: number;
}

/**
 * THE open quantity after supply: a mark's supplied pieces (suppliedBeyondCut) go against its BOM lines in the given
 * (BOM) order, never above a line's qty and never below 0. One { supplied, open } per line, same order as `lines`.
 */
export function netSupplied(lines: SupplyLineIn[], beyond: Map<string, number>): { supplied: number; open: number }[] {
  const left = new Map(beyond);
  return lines.map((l) => {
    const qty = Math.max(0, Math.floor(Number(l.qty) || 0));
    const k = orderMarkKey(l.orderId, l.markNo);
    const supplied = Math.min(qty, Math.max(0, left.get(k) ?? 0));
    if (supplied) left.set(k, (left.get(k) ?? 0) - supplied);
    return { supplied, open: qty - supplied };
  });
}

/** Pieces supplied per order + mark as one number (madeByMark's supplied, pro rata included) – the machine plan's count. */
export function suppliedOfMarks(made: Map<string, MadeOfMark>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [k, m] of made) if (m.supplied > 0) out.set(k, m.supplied);
  return out;
}

/**
 * Pieces made per order + mark in kg for orders with a mark-wise supply record (cockpit forecast): Σ min(BOM qty,
 * max(cut, supplied)) × unit kg of the mark. Orders without such a record are not in the result (their balance stays the
 * order-level BOM kg − max(cut kg, dispatched kg)).
 */
export function madeKgOfOrders(made: Map<string, MadeOfMark>, markWise: Set<number>, bom: Map<string, { qty: number; kg: number }>): Map<number, number> {
  const out = new Map<number, number>();
  for (const id of markWise) out.set(id, 0);
  for (const [k, b] of bom) {
    const id = Number(k.split('|')[0]);
    if (!markWise.has(id) || !(b.qty > 0)) continue;
    const m = made.get(k)?.made ?? 0;
    out.set(id, r3((out.get(id) ?? 0) + Math.min(b.qty, m) * (b.kg / b.qty)));
  }
  return out;
}

// ------------------------------------------------------------------ bars

export interface NeedBar {
  lengthMm: number;
  qty: number;
}

/**
 * Pieces a set of bars covers (first fit, longest piece first, kerf between cuts, end allowance off each bar) – the
 * same rule as netOpenByBars (src/lib/stores/stockReservation.ts), keeping which piece got how many.
 */
export function nestCover(pieces: { key: string; len: number; open: number }[], bars: NeedBar[], endAllowanceMm: number, kerfMm: number): Map<string, number> {
  const left = pieces.filter((p) => p.open > 0 && p.len > 0).map((p) => ({ ...p })).sort((a, b) => b.len - a.len);
  const got = new Map<string, number>();
  for (const b of bars)
    for (let i = 0; i < b.qty; i++) {
      let rem = b.lengthMm - endAllowanceMm;
      let n = 0;
      for (const p of left)
        while (p.open > 0 && rem >= p.len + (n ? kerfMm : 0)) {
          rem -= p.len + (n ? kerfMm : 0);
          p.open--;
          n++;
          got.set(p.key, (got.get(p.key) ?? 0) + 1);
        }
      if (!n) break; // nothing fits on this length – the other bars of the row are the same
    }
  return got;
}

// ------------------------------------------------------------------ netting

export interface NeedPieceIn {
  /** Unique key of the BOM line (bom piece id). */
  key: string;
  orderId: number;
  bomPieceId: number;
  markNo: string;
  sectionKey: string;
  /** Cut length the piece is planned at (mm). */
  lengthMm: number;
  /** BOM qty of the line (all sets). */
  bomQty: number;
  /** Pieces still to cut on open production cards of this BOM line. */
  onCards: number;
}

export interface NeedFacts {
  /** Pieces booked at cutting per order + mark (orderMarkKey). */
  cut: Map<string, number>;
  /** Pieces supplied per order + mark (combineSupplied). */
  supplied: Map<string, number>;
  /** Orders without a mark-wise supply record: share supplied by weight (proRataShare) – "Assumed". */
  proRata: Map<number, number>;
  /** Cutting-job pieces (reserved / received bars) planned and not yet cut, per order + mark. */
  jobsLeft: Map<string, number>;
  /** Store bars reserved to the order and not yet cut, per `${orderId}|${sectionKey}`. */
  ownBars: Map<string, NeedBar[]>;
  /** Pieces of pending stock allocations per `${orderId}|${bomPieceId}`, else per order + mark (`${orderId}|M:${MARK}`). */
  pendingPcs: Map<string, number>;
  /** Bars of pending stock-assign requests per `${orderId}|${sectionKey}`. */
  pendingBars: Map<string, NeedBar[]>;
  /** Pieces of issued indent lines not yet received, per order + mark. */
  onIndent: Map<string, number>;
}

export interface NeedBreakdown {
  bom: number;
  dispatched: number;
  ready: number;
  inProcess: number;
  allocated: number;
  pending: number;
  onIndent: number;
  /** What can still be given from stock (on indent counted unless "replace indent"). */
  open: number;
}

export interface NeedLine extends NeedPieceIn {
  need: NeedBreakdown;
  /** Dispatched pieces are the pro rata assumption (no mark-wise record). */
  assumedSupply: boolean;
}

export const emptyFacts = (): NeedFacts => ({ cut: new Map(), supplied: new Map(), proRata: new Map(), jobsLeft: new Map(), ownBars: new Map(), pendingPcs: new Map(), pendingBars: new Map(), onIndent: new Map() });

/**
 * Net every BOM line (pieces in BOM order per order) – see the header. `replaceIndent` = the pieces on issued indent
 * lines not yet received may be given from stock (the indent is to be reduced by Puja) – they stay in OPEN.
 */
export function netOpenNeeds(pieces: NeedPieceIn[], f: NeedFacts, s: { endAllowanceMm: number; kerfMm: number }, opts: { replaceIndent?: boolean } = {}): NeedLine[] {
  const lines = pieces.map((p) => {
    const bom = Math.max(0, Math.floor(Number(p.bomQty) || 0));
    return { ...p, rem: bom, assumedSupply: false, need: { bom, dispatched: 0, ready: 0, inProcess: 0, allocated: 0, pending: 0, onIndent: 0, open: 0 } as NeedBreakdown };
  });
  // Pro rata supply needs the mark's whole BOM qty (all its lines).
  const bomOfMark = new Map<string, number>();
  for (const l of lines) bomOfMark.set(orderMarkKey(l.orderId, l.markNo), (bomOfMark.get(orderMarkKey(l.orderId, l.markNo)) ?? 0) + l.need.bom);

  // 1. made (dispatched + ready) per mark, BOM order.
  const made = madeByMark(f.cut, f.supplied, f.proRata, bomOfMark);
  const madeLeft = new Map([...made].map(([k, m]) => [k, m.made]));
  const supLeft = new Map([...made].map(([k, m]) => [k, m.supplied]));
  for (const l of lines) {
    const k = orderMarkKey(l.orderId, l.markNo);
    const n = Math.min(l.rem, madeLeft.get(k) ?? 0);
    madeLeft.set(k, (madeLeft.get(k) ?? 0) - n);
    const d = Math.min(n, supLeft.get(k) ?? 0);
    supLeft.set(k, (supLeft.get(k) ?? 0) - d);
    l.need.dispatched += d;
    l.need.ready += n - d;
    l.rem -= n;
    if (d > 0 && made.get(k)?.assumed) l.assumedSupply = true;
  }
  // 2. in process: open production cards (per line), cutting jobs (per mark).
  const jobsLeft = new Map(f.jobsLeft);
  for (const l of lines) {
    const c = Math.min(l.rem, Math.max(0, Math.floor(l.onCards || 0)));
    l.rem -= c;
    const k = orderMarkKey(l.orderId, l.markNo);
    const j = Math.min(l.rem, jobsLeft.get(k) ?? 0);
    if (j) jobsLeft.set(k, (jobsLeft.get(k) ?? 0) - j);
    l.rem -= j;
    l.need.inProcess += c + j;
  }
  // 3. allocated: bars reserved to the order, nested on its open pieces of the section.
  const bySection = new Map<string, typeof lines>();
  for (const l of lines) {
    const k = `${l.orderId}|${l.sectionKey}`;
    (bySection.get(k) ?? bySection.set(k, []).get(k)!).push(l);
  }
  const nestInto = (bars: Map<string, NeedBar[]>, field: 'allocated' | 'pending') => {
    for (const [k, bs] of bars) {
      const ls = bySection.get(k);
      if (!ls || !bs.length) continue;
      const got = nestCover(ls.map((l) => ({ key: l.key, len: l.lengthMm, open: l.rem })), bs, s.endAllowanceMm, s.kerfMm);
      for (const l of ls) {
        const n = Math.min(l.rem, got.get(l.key) ?? 0);
        l.rem -= n;
        l.need[field] += n;
      }
    }
  };
  nestInto(f.ownBars, 'allocated');
  // 4. pending: stock allocations (per BOM line, else per mark), then stock-assign requests (bars nested).
  const pend = new Map(f.pendingPcs);
  for (const l of lines) {
    for (const k of [`${l.orderId}|${l.bomPieceId}`, `${l.orderId}|M:${needMarkKey(l.markNo)}`]) {
      const n = Math.min(l.rem, pend.get(k) ?? 0);
      if (!n) continue;
      pend.set(k, (pend.get(k) ?? 0) - n);
      l.rem -= n;
      l.need.pending += n;
    }
  }
  nestInto(f.pendingBars, 'pending');
  // 5. on indent (per mark, BOM order) – shown apart, taken off OPEN unless "replace indent".
  const ind = new Map(f.onIndent);
  for (const l of lines) {
    const k = orderMarkKey(l.orderId, l.markNo);
    const n = Math.min(l.rem, ind.get(k) ?? 0);
    if (n) ind.set(k, (ind.get(k) ?? 0) - n);
    l.need.onIndent = n;
    l.need.open = opts.replaceIndent ? l.rem : l.rem - n;
  }
  return lines.map(({ rem: _rem, ...l }) => l);
}

// ------------------------------------------------------------------ display

export function addNeed(a: NeedBreakdown, b: NeedBreakdown): NeedBreakdown {
  return { bom: a.bom + b.bom, dispatched: a.dispatched + b.dispatched, ready: a.ready + b.ready, inProcess: a.inProcess + b.inProcess, allocated: a.allocated + b.allocated, pending: a.pending + b.pending, onIndent: a.onIndent + b.onIndent, open: a.open + b.open };
}
export const zeroNeed = (): NeedBreakdown => ({ bom: 0, dispatched: 0, ready: 0, inProcess: 0, allocated: 0, pending: 0, onIndent: 0, open: 0 });

/** Hover text: "BOM 189 · dispatched 0 · ready 0 · in process 0 · allocated 0 · pending 189 · on indent 0 · OPEN 0". */
export function needText(b: NeedBreakdown, o: { assumedSupply?: boolean; replaceIndent?: boolean } = {}): string {
  return [
    `BOM ${b.bom}`,
    `dispatched ${b.dispatched}${o.assumedSupply ? ' (assumed – pro rata to the kg dispatched, no mark-wise record)' : ''}`,
    `ready ${b.ready}`,
    `in process ${b.inProcess}`,
    `allocated ${b.allocated}`,
    `pending ${b.pending}`,
    `on indent ${b.onIndent}${o.replaceIndent && b.onIndent ? ' (replace indent – offered)' : ''}`,
    `OPEN ${b.open}`,
  ].join(' · ');
}

/** kg of open pieces (unit kg × open), for summaries. */
export const openKg = (open: number, unitWtKg: number | null) => (unitWtKg ? r3(open * unitWtKg) : 0);
