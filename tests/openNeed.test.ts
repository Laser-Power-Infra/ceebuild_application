// Open need – one netting for Assign to order, Auto-assign, Home "Can start now from stock" and the RM indent stock
// first (rule 234, Puja 11-12-2026). Pure parts: src/lib/satya/openNeed.ts, src/lib/stores/earmark.ts, the earmark in
// matchOpenStock, and the Draft-indent rule (src/lib/rm/stockToIndents.ts, src/lib/planning/indentSplit.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combineSupplied, emptyFacts, madeByMark, needText, nestCover, netOpenNeeds, orderEligibility, orderMarkKey, proRataShare, type NeedFacts, type NeedPieceIn } from '../src/lib/satya/openNeed';
import { earmarkTagOfNote, ordersOfTag, parseEarmarkSetting, stockEarmark, type EarmarkOrder } from '../src/lib/stores/earmark';
import { matchOpenStock, type StockSource, type UncoveredNeed } from '../src/lib/satya/openStock';
import { netOpenByBars } from '../src/lib/stores/stockReservation';
import { DRAFT_NOT_OFFERED, stockDemandLine } from '../src/lib/rm/stockToIndents';
import { ISSUE_FIRST, splitProblem, splitRequestProblem } from '../src/lib/planning/indentSplit';

const CLOSED = ['Closed', 'Cancelled', 'Short-closed', 'Superseded', 'Supply history (from Tally)', 'Rework – closed', 'Rework – cancelled'];
const S = { endAllowanceMm: 0, kerfMm: 3 };
let seq = 0;
const piece = (orderId: number, markNo: string, sectionKey: string, lengthMm: number, bomQty: number, onCards = 0): NeedPieceIn => {
  seq++;
  return { key: String(seq), orderId, bomPieceId: seq, markNo, sectionKey, lengthMm, bomQty, onCards };
};
const facts = (f: Partial<NeedFacts>): NeedFacts => ({ ...emptyFacts(), ...f });
const byMark = (lines: ReturnType<typeof netOpenNeeds>) => Object.fromEntries(lines.map((l) => [`${l.orderId} ${l.markNo}`, l.need]));

test('orders: cancelled / superseded / balance moved / closed / dispatched / billed are not live; part dispatched is', () => {
  assert.deepEqual(orderEligibility({ cancelStatus: 'SUPERSEDED', status: 'Superseded', replacedByPo: 'OZ26D08-001' }, CLOSED), { ok: false, why: 'Superseded by PO OZ26D08-001' });
  assert.equal(orderEligibility({ cancelStatus: 'CANCELLED', status: 'Cancelled' }, CLOSED).ok, false);
  assert.deepEqual(orderEligibility({ cancelStatus: null, status: 'Part dispatched', replacedByPo: 'OZ26D08-001' }, CLOSED), { ok: false, why: 'Balance moved to PO OZ26D08-001' });
  assert.equal(orderEligibility({ cancelStatus: null, status: 'Closed' }, CLOSED).ok, false);
  assert.deepEqual(orderEligibility({ cancelStatus: null, status: 'Dispatched' }, CLOSED), { ok: false, why: 'Order Dispatched (fully supplied)' });
  assert.equal(orderEligibility({ cancelStatus: null, status: 'Billed' }, CLOSED).ok, false);
  assert.equal(orderEligibility({ cancelStatus: null, status: 'Part dispatched' }, CLOSED).ok, true);
  assert.equal(orderEligibility({ cancelStatus: null, status: 'In production' }, CLOSED).ok, true);
});

test('supplied: app packing lists + the highest legacy record (never added twice); made = max(cut, supplied)', () => {
  const s = combineSupplied([
    { orderId: 9, mark: 'B2', pieces: 120, source: 'LEGACY_MARK_SUPPLY' },
    { orderId: 9, mark: 'B2', pieces: 100, source: 'LEGACY_TRACE' },
    { orderId: 9, mark: 'B2', pieces: 10, source: 'APP' },
    { orderId: 9, mark: 'M1', pieces: 0, source: 'LEGACY_MARK_SUPPLY' },
  ]);
  assert.equal(s.byMark.get('9|B2'), 130);
  assert.equal(s.byMark.has('9|M1'), false);
  assert.deepEqual([...s.markWise], [9]);
  const made = madeByMark(new Map([['9|B2', 40], ['9|M1', 20]]), s.byMark, new Map(), new Map());
  assert.deepEqual(made.get('9|B2'), { made: 130, supplied: 130, cut: 40, assumed: false });
  assert.deepEqual(made.get('9|M1'), { made: 20, supplied: 0, cut: 20, assumed: false });
  // order_mark_supply SHORT_SUPPLY only (0 supplied pcs): the order is mark-wise (no pro rata), nothing supplied.
  const short = combineSupplied([{ orderId: 12, mark: 'M1', pieces: 0, source: 'LEGACY_MARK_SUPPLY' }]);
  assert.deepEqual([...short.markWise], [12]);
  assert.equal(short.byMark.size, 0);
  // Pro rata: no mark-wise record, half the kg dispatched.
  assert.equal(proRataShare(5000, 10000), 0.5);
  assert.equal(proRataShare(0, 10000), null);
  assert.equal(proRataShare(12000, 10000), 1);
  const pr = madeByMark(new Map(), new Map(), new Map([[7, 0.5]]), new Map([['7|A1', 101]]));
  assert.deepEqual(pr.get('7|A1'), { made: 50, supplied: 50, cut: 0, assumed: true });
});

test('Puja case 2: ISMC 100x50 1630 × 88 – BD26Y-00023 net of pending stock-assign #22 / #23 = No open need; another order stays', () => {
  const bd = 23;
  const other = 41;
  const pieces = [piece(bd, 'CH-1', 'ISMC100X50', 780, 189), piece(other, 'CH-7', 'ISMC100X50', 780, 30)];
  // #22 60 bars + #23 35 bars of 1630 mm for BD26Y-00023: 2 pcs per bar (780 + 3 + 780 ≤ 1630) = 190 ≥ 189.
  const f = facts({ pendingBars: new Map([[`${bd}|ISMC100X50`, [{ lengthMm: 1630, qty: 60 }, { lengthMm: 1630, qty: 35 }]]]) });
  const r = byMark(netOpenNeeds(pieces, f, S));
  assert.equal(r[`${bd} CH-1`].bom, 189);
  assert.equal(r[`${bd} CH-1`].pending, 189);
  assert.equal(r[`${bd} CH-1`].open, 0);
  assert.equal(r[`${other} CH-7`].open, 30);
  assert.equal(needText(r[`${bd} CH-1`]), 'BOM 189 · dispatched 0 · ready 0 · in process 0 · allocated 0 · pending 189 · on indent 0 · OPEN 0');
});

test('Puja case 1 (+ 11-12 update): Flat 75x6 – order 9 keeps only its M1 / M2 short supply, order 29 its 33-set need net of B2 / B3 ready and the cutting order; never merged', () => {
  const o9 = 9; // OZ26826-003: 100 sets, every mark except M1 / M2 supplied (legacy, billed)
  const o29 = 29; // OZ26D08-001: 33 sets
  const sk = 'FLAT75X6';
  const pieces = [
    piece(o9, 'B2', sk, 2900, 200),
    piece(o9, 'B3', sk, 2900, 200),
    piece(o9, 'M1', sk, 1450, 500),
    piece(o9, 'M2', sk, 1450, 200),
    piece(o29, 'B2', sk, 2900, 66),
    piece(o29, 'B3', sk, 2900, 66),
    piece(o29, 'M1', sk, 1450, 165, 33), // today's cutting order: 33 pcs M1 on an open card
    piece(o29, 'M2', sk, 1450, 66),
  ];
  const sup = combineSupplied([
    { orderId: o9, mark: 'B2', pieces: 200, source: 'LEGACY_MARK_SUPPLY' },
    { orderId: o9, mark: 'B3', pieces: 200, source: 'LEGACY_MARK_SUPPLY' },
  ]);
  const f = facts({
    supplied: sup.byMark,
    // Order 9: Satya's entry #10 = 20 M1 + 8 M2; order 29: finished parts 40 B2 + 39 B3 (approved = From stock cutting entries).
    cut: new Map([[orderMarkKey(o9, 'M1'), 20], [orderMarkKey(o9, 'M2'), 8], [orderMarkKey(o29, 'B2'), 40], [orderMarkKey(o29, 'B3'), 39]]),
  });
  const r = byMark(netOpenNeeds(pieces, f, S));
  assert.deepEqual([r['9 B2'].dispatched, r['9 B2'].open, r['9 B3'].open], [200, 0, 0]);
  assert.deepEqual([r['9 M1'].ready, r['9 M1'].open, r['9 M2'].ready, r['9 M2'].open], [20, 480, 8, 192]);
  assert.deepEqual([r['29 B2'].ready, r['29 B2'].open, r['29 B3'].ready, r['29 B3'].open], [40, 26, 39, 27]);
  assert.deepEqual([r['29 M1'].inProcess, r['29 M1'].open, r['29 M2'].open], [33, 132, 66]);
  // Per order, per BOM: order 29's M1 need never includes order 9's shortage and vice versa.
  assert.equal(r['9 M1'].bom, 500);
  assert.equal(r['29 M1'].bom, 165);
});

test('a part-dispatched order with only an order-level dispatch kg: dispatched pro rata ("Assumed"), the higher of cut / supplied counts', () => {
  const pieces = [piece(5, 'A1', 'ISA50X50X5', 1000, 100), piece(5, 'A2', 'ISA50X50X5', 800, 40)];
  const f = facts({ proRata: new Map([[5, 0.6]]), cut: new Map([['5|A2', 30]]) });
  const lines = netOpenNeeds(pieces, f, S);
  const r = byMark(lines);
  assert.deepEqual([r['5 A1'].dispatched, r['5 A1'].open], [60, 40]);
  // A2: cut 30 > pro rata 24 → made 30 (24 dispatched, 6 ready), open 10.
  assert.deepEqual([r['5 A2'].dispatched, r['5 A2'].ready, r['5 A2'].open], [24, 6, 10]);
  assert.equal(lines[0].assumedSupply, true);
  assert.match(needText(r['5 A1'], { assumedSupply: true }), /dispatched 60 \(assumed – pro rata/);
});

test('in process (cards + cutting jobs), allocated (own reserved bars), pending allocations, on indent (apart unless Replace indent)', () => {
  const pieces = [piece(3, 'P1', 'FLAT50X6', 1000, 50, 5), piece(3, 'P2', 'FLAT50X6', 500, 20)];
  const p1 = pieces[0];
  const f = facts({
    jobsLeft: new Map([['3|P1', 5]]),
    // Per 6000 bar: 5 × P1 1000 (+ kerf) and the 988 mm left takes one P2 500 → 10 P1 + 2 P2.
    ownBars: new Map([['3|FLAT50X6', [{ lengthMm: 6000, qty: 2 }]]]),
    pendingPcs: new Map([[`3|${p1.bomPieceId}`, 10], ['3|M:P2', 4]]),
    onIndent: new Map([['3|P1', 15], ['3|P2', 6]]),
  });
  const r = byMark(netOpenNeeds(pieces, f, S));
  assert.deepEqual(r['3 P1'], { bom: 50, dispatched: 0, ready: 0, inProcess: 10, allocated: 10, pending: 10, onIndent: 15, open: 5 });
  assert.deepEqual(r['3 P2'], { bom: 20, dispatched: 0, ready: 0, inProcess: 0, allocated: 2, pending: 4, onIndent: 6, open: 8 });
  const ri = byMark(netOpenNeeds(pieces, f, S, { replaceIndent: true }));
  assert.equal(ri['3 P1'].open, 20);
  assert.equal(ri['3 P1'].onIndent, 15);
  // Never below 0: everything covered.
  const all = byMark(netOpenNeeds([piece(4, 'Z', 'X', 100, 10, 50)], emptyFacts(), S));
  assert.deepEqual([all['4 Z'].inProcess, all['4 Z'].open], [10, 0]);
});

test('nestCover gives the same pieces as netOpenByBars (one bar rule)', () => {
  const ps = [{ key: 'a', len: 1450, open: 30 }, { key: 'b', len: 2900, open: 10 }];
  const bars = [{ lengthMm: 6000, qty: 7 }];
  const got = nestCover(ps, bars, 0, 3);
  const left = netOpenByBars(ps.map((p) => ({ len: p.len, open: p.open })), bars, 0, 3);
  assert.equal(30 - (left.find((p) => p.len === 1450)?.open ?? 0), got.get('a') ?? 0);
  assert.equal(10 - (left.find((p) => p.len === 2900)?.open ?? 0), got.get('b') ?? 0);
});

const ORDERS: EarmarkOrder[] = [
  { id: 1, poNumber: 'NC26Y-00008', words: ['UPCL', 'Dehradun', null] },
  { id: 2, poNumber: 'O226Y-00051', words: [null, null] },
  { id: 3, poNumber: 'AKS/RNC/UPCL/Uttarakhand/PO/14(A)', words: [] },
  { id: 4, poNumber: 'OZ26D08-001', words: ['APDCL', 'Badarpur'] },
  { id: 5, poNumber: 'N926Y-00023', words: ['KESCo', 'UPCLOSE'] },
];
const SETTING = parseEarmarkSetting('UPCL: NC26Y-00008, NC26Y-00016, O226Y-00051, AKS/RNC/UPCL/Uttarakhand/PO/14(A)');

test('earmark: "UPCL – DO NOT USE FOR OTHER ORDERS" stock goes only to UPCL orders (listed POs + orders naming UPCL)', () => {
  assert.deepEqual(SETTING, [{ tag: 'UPCL', poNos: ['NC26Y-00008', 'NC26Y-00016', 'O226Y-00051', 'AKS/RNC/UPCL/Uttarakhand/PO/14(A)'] }]);
  assert.equal(earmarkTagOfNote('[GALVANISED] old mark SC-1 | UPCL – DO NOT USE FOR OTHER ORDERS | GALV import'), 'UPCL');
  assert.equal(earmarkTagOfNote('UPCL - do not use for other orders'), 'UPCL');
  assert.equal(earmarkTagOfNote('free offcut'), null);
  assert.deepEqual(ordersOfTag('UPCL', SETTING, ORDERS), [1, 2, 3]);
  assert.deepEqual(stockEarmark({ note: 'UPCL – DO NOT USE FOR OTHER ORDERS' }, SETTING, ORDERS)?.orderIds, [1, 2, 3]);
  assert.deepEqual(stockEarmark({ note: 'kept for NC26Y-00016 galv' }, SETTING, ORDERS)?.orderIds, [1, 2, 3]);
  assert.match(stockEarmark({ note: null, reservedOrderId: 2 }, SETTING, ORDERS)?.why ?? '', /Reserved to UPCL order O226Y-00051/);
  assert.equal(stockEarmark({ note: 'offcut after cutting', reservedOrderId: 4 }, SETTING, ORDERS), null);
  // The open-stock match never gives an earmarked row to another order.
  const need = (orderId: number): UncoveredNeed => ({ orderId, poNumber: `#${orderId}`, bomPieceId: orderId, markNo: 'SC-1', sectionKey: 'FLAT50X6', grade: null, cutLengthMm: 900, openPcs: 5, unitWtKg: 2, partCode: null, priorityRank: 1, due: null });
  const src: StockSource = { kind: 'CUT_PIECE', id: 77, sectionKey: 'FLAT50X6', grade: null, lengthMm: 900, nos: 5, onlyOrderIds: [1, 2, 3] };
  assert.deepEqual(matchOpenStock([src], [need(4)], { allowanceMm: 3, sameGrade: true }), []);
  assert.deepEqual(matchOpenStock([src], [need(4), need(1)], { allowanceMm: 3, sameGrade: true }).map((a) => [a.orderId, a.pcs]), [[1, 5]]);
  const bar: StockSource = { kind: 'FREE_BAR', id: 78, sectionKey: 'FLAT50X6', grade: null, lengthMm: 6000, nos: 2, onlyOrderIds: [1] };
  assert.deepEqual(matchOpenStock([bar], [need(4)], { allowanceMm: 3, sameGrade: true }), []);
});

test('Draft indents are never demand for stock proposals; the split panel asks to issue first (a request raised earlier still applies)', () => {
  assert.equal(stockDemandLine('DRAFT'), false);
  assert.equal(stockDemandLine('draft'), false);
  assert.equal(stockDemandLine('ISSUED'), true);
  assert.equal(stockDemandLine('LEGACY'), true);
  assert.match(DRAFT_NOT_OFFERED, /issue the indent first/);
  const line = { bars: 10, bufferBars: 0, wtKg: 100, orderedToKind: 'NOT_ORDERED' };
  assert.equal(splitRequestProblem({ ...line, indentStatus: 'DRAFT' }, 2), ISSUE_FIRST);
  assert.equal(splitRequestProblem({ ...line, indentStatus: 'ISSUED' }, 2), null);
  assert.equal(splitProblem({ ...line, indentStatus: 'DRAFT' }, 2), null);
});
