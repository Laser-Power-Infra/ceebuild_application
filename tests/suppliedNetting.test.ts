// Rule 235 extended (Puja 11-12-2026, OZ26826-003): supplied marks (order_mark_supply SUPPLIED) are netted by every
// planning consumer – production plan (cutting jobs), daily plan / cards / receipt plan / optimizer input (openDemand:
// made = cut + supplied beyond cut), machine plan (stageBalance), RM lot AUTO allocation (suppliedKg cap), stock first
// (bomLessSupplied), RM indent (madeByMark) and the cockpit forecast (fabBalanceKgOf). SHORT_SUPPLY marks stay open; an
// order without supply records is unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combineSupplied, madeByMark, madeKgOfOrders, netSupplied, orderMarkKey, suppliedBeyondCut, suppliedOfMarks, type SuppliedRow } from '../src/lib/satya/openNeed';
import { allocateLots, autoLots, withPinned, type AllocDemand, type AllocLot } from '../src/lib/rm/lotAllocate';
import { stageBalance } from '../src/lib/planning/machineDays';
import { bomLessSupplied } from '../src/lib/production/stockPlanReduce';
import { fabBalanceKgOf } from '../src/lib/cockpit/forecast';

// OZ26826-003 (order 9), 100 sets: A1 2 / set and B2 1 / set recorded SUPPLIED (legacy dispatch, billed); M1 10 / set
// with 500 supplied + SHORT 500; M2 4 / set SHORT only (nothing supplied); K1 2 / set SHORT 200.
const O9 = 9;
const rows9: SuppliedRow[] = [
  { orderId: O9, mark: 'A1', pieces: 200, source: 'LEGACY_MARK_SUPPLY' },
  { orderId: O9, mark: 'B2', pieces: 100, source: 'LEGACY_MARK_SUPPLY' },
  { orderId: O9, mark: 'M1', pieces: 500, source: 'LEGACY_MARK_SUPPLY' },
  { orderId: O9, mark: 'M2', pieces: 0, source: 'LEGACY_MARK_SUPPLY' }, // SHORT_SUPPLY row only – never supplied
  { orderId: O9, mark: 'K1', pieces: 0, source: 'LEGACY_MARK_SUPPLY' },
];
const lines9 = [
  { orderId: O9, markNo: 'A1', qty: 200 },
  { orderId: O9, markNo: 'B2', qty: 100 },
  { orderId: O9, markNo: 'M1', qty: 1000 },
  { orderId: O9, markNo: 'M2', qty: 400 },
  { orderId: O9, markNo: 'K1', qty: 200 },
];
const made9 = (cut: Map<string, number> = new Map()) => {
  const s = combineSupplied(rows9);
  return madeByMark(cut, s.byMark, new Map(), new Map());
};

test('supplied beyond cut: SUPPLIED pieces less what the cutting entries already hold; SHORT_SUPPLY never supplied', () => {
  const b = suppliedBeyondCut(made9(new Map([[orderMarkKey(O9, 'B2'), 30]])));
  assert.equal(b.get('9|A1'), 200);
  assert.equal(b.get('9|B2'), 70); // 30 cut in the app are counted by the consumer's own cut count
  assert.equal(b.get('9|M1'), 500);
  assert.equal(b.has('9|M2'), false);
  assert.equal(b.has('9|K1'), false);
  // cut above supplied = nothing beyond
  assert.equal(suppliedBeyondCut(made9(new Map([['9|A1', 250]]))).has('9|A1'), false);
});

test('production plan / open BOM: supplied marks get no open pieces, short-supply marks stay planned (OZ26826-003)', () => {
  const net = netSupplied(lines9, suppliedBeyondCut(made9()));
  assert.deepEqual(
    net.map((n) => n.open),
    [0, 0, 500, 400, 200],
  );
  assert.deepEqual(
    net.map((n) => n.supplied),
    [200, 100, 500, 0, 0],
  );
});

test('production plan: supply goes against a mark’s lines in BOM order after the kept jobs, never below 0', () => {
  // M1 on two lengths (600 + 400); kept jobs left 550 and 400 open; 500 supplied beyond cut.
  const net = netSupplied(
    [
      { orderId: O9, markNo: 'm1 ', qty: 550 },
      { orderId: O9, markNo: 'M1', qty: 400 },
      { orderId: O9, markNo: 'A1', qty: 0 },
    ],
    new Map([
      ['9|M1', 500],
      ['9|A1', 200],
    ]),
  );
  assert.deepEqual(net, [
    { supplied: 500, open: 50 },
    { supplied: 0, open: 400 },
    { supplied: 0, open: 0 },
  ]);
});

test('no supply records = every consumer unchanged', () => {
  const s = combineSupplied([]);
  const made = madeByMark(new Map([['5|X1', 40]]), s.byMark, new Map(), new Map([['5|X1', 100]]));
  const beyond = suppliedBeyondCut(made);
  assert.equal(beyond.size, 0);
  // openDemand: made = cut + beyond = cut
  assert.equal(made.get('5|X1')!.made, 40);
  // production plan / lot allocation lines: open = qty
  assert.deepEqual(netSupplied([{ orderId: 5, markNo: 'X1', qty: 60 }], beyond), [{ supplied: 0, open: 60 }]);
  // machine plan: supplied 0 = entries only (as before, negative entries kept)
  const route = ['SHEARING', 'PUNCHING'] as const;
  const e = (op: string) => (op === 'SHEARING' ? 40 : op === 'PUNCHING' ? -5 : 0);
  const old = (op: string, i: number) => {
    const done = Math.min(100, e(op));
    const prevDone = i === 0 ? 100 : Math.min(100, e(route[i - 1]));
    const pending = Math.max(0, 100 - done);
    return { op, pending, ready: i === 0 ? pending : Math.max(0, Math.min(pending, prevDone - done)) };
  };
  assert.deepEqual(stageBalance([...route], 100, e), route.map((op, i) => old(op, i)));
  assert.equal(suppliedOfMarks(made).size, 0);
  // stock first: BOM as it is
  const bom = new Map<string, number | null>([['X1', 100]]);
  assert.deepEqual([...bomLessSupplied(bom, beyond)], [...bom]);
  // cockpit: the old max(cut, dispatched)
  assert.equal(fabBalanceKgOf(1000, 200, 300), 700);
  assert.equal(fabBalanceKgOf(1000, 200, 300, null), 700);
  assert.equal(madeKgOfOrders(made, new Set(), new Map([['5|X1', { qty: 100, kg: 500 }]])).size, 0);
});

test('openDemand: made = cut + supplied beyond cut = max(cut, supplied) per mark', () => {
  const cut = new Map([
    ['9|B2', 30],
    ['9|M1', 600],
  ]);
  const made = made9(cut);
  const beyond = suppliedBeyondCut(made);
  for (const k of ['9|A1', '9|B2', '9|M1', '9|M2']) assert.equal((cut.get(k) ?? 0) + (beyond.get(k) ?? 0), made.get(k)?.made ?? 0, k);
  assert.equal(made.get('9|M1')!.made, 600); // cut above the 500 supplied – counted once
});

test('machine plan: supplied pieces are done at every stage; short supply still pending', () => {
  const route = ['SHEARING', 'PUNCHING', 'NUMBERING'] as const;
  // A1 fully supplied, nothing entered in the app
  assert.deepEqual(
    stageBalance([...route], 200, () => 0, 200).map((x) => x.pending),
    [0, 0, 0],
  );
  // M1: 500 of 1000 supplied, 100 more cut in the app
  const m1 = stageBalance([...route], 1000, (op) => (op === 'SHEARING' ? 600 : 0), 500);
  assert.deepEqual(
    m1.map((x) => [x.pending, x.ready]),
    [
      [400, 400],
      [500, 100],
      [500, 0],
    ],
  );
  const sup = suppliedOfMarks(made9());
  assert.equal(sup.get('9|A1'), 200);
  assert.equal(sup.has('9|M2'), false);
});

const lot = (p: Partial<AllocLot>): AllocLot => ({ lotId: 1, sectionKey: 'L50X50X5', lengthMm: 6000, bars: 10, kgPerBar: 22.6, indentLineId: 11, indentOrderId: O9, receiptOrderId: O9, ...p });
const dem = (p: Partial<AllocDemand>): AllocDemand => ({ orderId: O9, sectionKey: 'L50X50X5', openKg: 0, minPieceMm: 500, rank: 2, due: null, ...p });
const barsOf = (xs: { orderId: number | null; bars: number }[], o: number | null) => xs.filter((s) => s.orderId === o).reduce((a, s) => a + s.bars, 0);

test('lot allocation: a fully supplied section of the indent line order gets nothing – bars go by priority, rest Free', () => {
  const out = allocateLots([lot({ bars: 10 })], [dem({ openKg: 0, suppliedKg: 900 }), dem({ orderId: 29, openKg: 4 * 22.6, rank: 1 })], { lineOpenBars: { 11: 8 }, knownOrders: new Set([O9, 29]) });
  assert.equal(barsOf(out, O9), 0);
  assert.equal(barsOf(out, 29), 4);
  assert.equal(barsOf(out, null), 6);
});

test('lot allocation: short supply – the indent line order is capped at its open need, never above it', () => {
  const open = 3 * 22.6 - 1; // just under 3 bars
  const out = allocateLots([lot({ bars: 10 })], [dem({ openKg: open, suppliedKg: 500 })], { lineOpenBars: { 11: 8 }, knownOrders: new Set([O9]) });
  const got = barsOf(out, O9);
  assert.equal(got, 3);
  assert.ok((got - 1) * 22.6 < open + 1e-6, 'never a whole bar above the open need');
  assert.equal(out.find((s) => s.orderId === O9)?.basis, 'INDENT');
  // the same order without supply: the line's open bars as before (8), whatever the open kg
  const old = allocateLots([lot({ bars: 10 })], [dem({ openKg: open })], { lineOpenBars: { 11: 8 }, knownOrders: new Set([O9]) });
  assert.equal(barsOf(old, O9), 8);
  // many lots of the line: the cap is shared (open kg goes down with each bar given)
  const two = allocateLots([lot({ lotId: 1, bars: 2 }), lot({ lotId: 2, bars: 5, lengthMm: 5500 })], [dem({ openKg: open, suppliedKg: 500 })], { lineOpenBars: { 11: 8 }, knownOrders: new Set([O9]) });
  assert.equal(barsOf(two, O9), 3);
});

test('lot allocation: pinned (counted) bars and MANUAL lots are never touched by the supply netting', () => {
  const lots = [lot({ lotId: 1, bars: 10 }), lot({ lotId: 2, bars: 4 })];
  // lot 2 has a MANUAL row: never re-allocated
  const auto = autoLots(
    lots.map((l) => ({ ...l, id: l.lotId })),
    new Set([2]),
  );
  assert.deepEqual(
    auto.map((l) => l.id),
    [1],
  );
  // 2 bars of lot 1 counted on order 9's issued indent stay with it (off the lot before the rule runs)
  const adj = withPinned(auto, [dem({ openKg: 0, suppliedKg: 900 })], [{ lotId: 1, orderId: O9, bars: 2 }]);
  assert.equal(adj.lots[0].bars, 8);
  assert.equal(adj.demand[0].suppliedKg, 900);
  const out = allocateLots(adj.lots, adj.demand, { lineOpenBars: { 11: 8 }, knownOrders: new Set([O9]) });
  assert.equal(barsOf(out, O9), 0);
  assert.equal(barsOf(out, null), 8);
});

test('stock first: BOM less supplied per mark (loose mark key), null stays null', () => {
  const bom = new Map<string, number | null>([
    ['B2', 100],
    ['L1KIT2', 49],
    ['M1', 1000],
    ['X9', null],
  ]);
  const out = bomLessSupplied(
    bom,
    new Map([
      ['9|B2', 100],
      ['9|L1 KIT-2', 60],
      ['9|M1', 500],
      ['9|X9', 5],
    ]),
  );
  assert.equal(out.get('B2'), 0);
  assert.equal(out.get('L1KIT2'), 0);
  assert.equal(out.get('M1'), 500);
  assert.equal(out.get('X9'), null);
  assert.equal(bom.get('B2'), 100, 'input not changed');
});

test('cockpit forecast: kg made per mark for an order with a mark-wise supply record', () => {
  const made = made9(new Map([['9|M2', 100]]));
  const bom = new Map([
    ['9|A1', { qty: 200, kg: 400 }],
    ['9|B2', { qty: 100, kg: 300 }],
    ['9|M1', { qty: 1000, kg: 2000 }],
    ['9|M2', { qty: 400, kg: 800 }],
    ['9|K1', { qty: 200, kg: 100 }],
  ]);
  const kg = madeKgOfOrders(made, new Set([O9]), bom);
  // A1 400 + B2 300 + M1 500 × 2 + M2 100 × 2 = 1900
  assert.equal(kg.get(O9), 1900);
  const ordered = 3600;
  assert.equal(fabBalanceKgOf(ordered, 200, 1500, kg.get(O9)), 1700);
  // Tally kg higher than the mark-wise made: the old rule still wins
  assert.equal(fabBalanceKgOf(ordered, 200, 2500, kg.get(O9)), 1100);
});
