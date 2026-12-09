// Puja 09-12-2026 (KESCo N926Y-00023, order 26): store row Flat 40x5 × 6000 × 10 bars assigned through
// /stock/assign (IND-26-STOCK) vanished from Factory › Stock and was not netted off the RM indent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignedIndentNo, assignedOrderId, netOpenByBars, reservationOrderId, reservedToOrder, reservedToOther, rowsForIndent, uncutLotKg } from '../src/lib/stores/stockReservation';
import { planIndent, type CutSettings, type PlanPiece, type SectionInfo, type StockLot } from '../src/lib/planning/cutting';
import { STOCK_ASSIGNED_LABEL, summariseIndent } from '../src/lib/planning/indentView';
import { STOCK_FILTERS, rowsOfFilter, stockFilterOf } from '../src/lib/factory/stockFilter';
import { stockFigures } from '../src/lib/factory/stockFigures';

test('reservation codes: IND-<order>-STOCK = assigned, IND-<order>-<n> = kept for an indent', () => {
  assert.equal(assignedIndentNo(26), 'IND-26-STOCK');
  assert.equal(assignedOrderId('IND-26-STOCK'), 26);
  assert.equal(assignedOrderId('IND-26-1'), null);
  assert.equal(assignedOrderId('LG-26-STOCK'), null);
  assert.equal(assignedOrderId(null), null);
  assert.equal(reservationOrderId('IND-26-STOCK'), 26);
  assert.equal(reservationOrderId('IND-26-3'), 26);
  assert.equal(reservationOrderId('IND-x-3'), null);
  assert.equal(reservationOrderId(''), null);
  assert.ok(reservedToOrder('IND-26-STOCK', 26));
  assert.ok(!reservedToOrder('IND-261-STOCK', 26));
  assert.ok(reservedToOther('IND-27-STOCK', 26));
  assert.ok(!reservedToOther('IND-26-2', 26));
  assert.ok(!reservedToOther(null, 26), 'free row is not another order’s');
});

test('rowsForIndent: own assigned first, own indent rows next, free last; other orders and netted allocations never', () => {
  const rows = [
    { id: 1, reservedIndentNo: null },
    { id: 63, reservedIndentNo: 'IND-26-STOCK' },
    { id: 70, reservedIndentNo: 'IND-27-STOCK' },
    { id: 71, reservedIndentNo: 'IND-27-1' },
    { id: 72, reservedIndentNo: 'IND-26-1' },
    { id: 80, reservedIndentNo: 'IND-26-STOCK' },
  ];
  const r = rowsForIndent(rows, 26, [80]);
  assert.deepEqual(r.assigned.map((x) => x.id), [63]);
  assert.deepEqual(r.own.map((x) => x.id), [72]);
  assert.deepEqual(r.free.map((x) => x.id), [1]);
  // No order (old callers): only free rows are planner stock.
  const none = rowsForIndent(rows, 0);
  assert.deepEqual([none.assigned.length, none.own.length, none.free.map((x) => x.id)], [0, 0, [1]]);
});

const S: CutSettings = { stdBarMm: 6000, maxCustomMm: 6000, endAllowanceMm: 0, kerfMm: 3, tolPlusMm: 20, bufferPct: 0, minOffcutMm: 300, customMinBars: 5, nestPlusMm: 20, stockMinYieldPct: 60 };
const SEC: Record<string, SectionInfo> = { FL40X5: { label: 'Flat 40x5', kgPerM: 1.57, maxBarMm: 6000 } };
const pc = (markNo: string, lengthMm: number, qty: number): PlanPiece => ({ markNo, sectionKey: 'FL40X5', lengthMm, qty });

test('KESCo: 10 assigned Flat 40x5 × 6000 bars are used first and netted off the indent', () => {
  const assigned: StockLot = { sectionKey: 'FL40X5', lengthMm: 6000, nos: 10, note: 'store#63 (full bars) (assigned)', assigned: true };
  // 1450 mm pieces: 4 per measured 6000 bar (4 × 1450 + 3 × 3 = 5809).
  const pieces = [pc('1-FL-1', 1450, 100)];
  const without = planIndent(pieces, SEC, S, 'STANDARD');
  const withStock = planIndent(pieces, SEC, S, 'STANDARD', [assigned]);
  const use = withStock.stock![0];
  assert.equal(use.barsUsed, 10);
  assert.equal(use.pieces, 40);
  assert.equal(use.assigned, true);
  assert.equal(without.totals.bars - withStock.totals.bars, 10, '10 bars fewer to buy');
});

test('assigned bars ignore the minimum-yield rule (Puja’s decision); free bars keep it', () => {
  // 1000 mm pieces, only 2 left: 2 × 1000 on a 6000 bar = 33 % < 60 %.
  const pieces = [pc('1-FL-2', 1000, 2)];
  const free: StockLot = { sectionKey: 'FL40X5', lengthMm: 6000, nos: 1, note: 'store#1 (full bars)' };
  const mine: StockLot = { ...free, note: 'store#63 (full bars) (assigned)', assigned: true };
  const a = planIndent(pieces, SEC, S, 'STANDARD', [free]);
  assert.equal(a.stock![0].barsUsed, 0, 'free bar stays free below the yield');
  const b = planIndent(pieces, SEC, S, 'STANDARD', [mine]);
  assert.equal(b.stock![0].barsUsed, 1, 'assigned bar used whatever the yield');
  assert.equal(b.totals.bars, 0);
  // Piece-length lots (forLengthMm) too.
  const c = planIndent(pieces, SEC, S, 'STANDARD', [{ ...mine, forLengthMm: 1000 }]);
  assert.equal(c.stock![0].pieces, 2);
  assert.equal(planIndent(pieces, SEC, S, 'STANDARD', [{ ...free, forLengthMm: 1000 }]).stock![0].pieces, 0);
});

test('indent summary: assigned store bars are their own "From stock (assigned)" line', () => {
  const s = summariseIndent({
    order: { orderId: 26, poNumber: 'N926Y-00023', client: 'KESCo' },
    lines: [],
    patterns: [{ sectionKey: 'FL40X5', sectionLabel: 'Flat 40x5', barLengthMm: 6000, lineType: 'STOCK', cuts: Array(4).fill({ markNo: '1-FL-1', lengthMm: 1450 }), count: 12, offcutMm: 191 }],
    stock: [
      { sectionKey: 'FL40X5', sectionLabel: 'Flat 40x5', lengthMm: 6000, nos: 10, pieces: 40, barsUsed: 10, note: 'store#63 (full bars) (assigned)', assigned: true, stockId: 63, kind: 'FULL' },
      { sectionKey: 'FL40X5', sectionLabel: 'Flat 40x5', lengthMm: 6000, nos: 5, pieces: 8, barsUsed: 2, note: 'store#5 (full bars)', stockId: 5, kind: 'FULL' },
    ],
    sections: { FL40X5: { kgPerM: 1.57 } },
    rule: { stepMm: 0, maxBarMm: 0 },
  });
  const rows = s.sections[0].rows;
  assert.deepEqual(rows.map((r) => [r.orderedTo[0], r.bars, r.pcs]), [[STOCK_ASSIGNED_LABEL, 10, 40], ['From stock', 2, 8]]);
  // Store patterns counted once (on the first line), not twice.
  assert.equal(rows[0].marks[0].pcs, 48);
  assert.equal(rows[1].marks.length, 0);
  assert.equal(s.stockUsed.find((x) => x.stockId === 63)!.ref, 'Store #63 – assigned to this order');
  assert.equal(s.stockUsedKg, 113.04);
});

test('assign candidates: open pieces less what the order’s assigned bars already cover', () => {
  const left = netOpenByBars([{ len: 1450, open: 100 }, { len: 500, open: 3 }], [{ lengthMm: 6000, qty: 10 }], 0, 3);
  // Each bar: 4 × 1450 (5809) – the 500 does not fit after (5809 + 3 + 500 > 6000).
  assert.deepEqual(left, [{ len: 1450, open: 60 }, { len: 500, open: 3 }]);
  assert.deepEqual(netOpenByBars([{ len: 7000, open: 2 }], [{ lengthMm: 6000, qty: 5 }], 0, 3), [{ len: 7000, open: 2 }]);
  assert.deepEqual(netOpenByBars([{ len: 1000, open: 2 }], [], 0, 3), [{ len: 1000, open: 2 }]);
});

test('Stock page: an assigned store row is in "Assigned (uncut, on an order)" and in the totals', () => {
  assert.equal(uncutLotKg(500, 800), 0);
  assert.equal(uncutLotKg(1000, 400), 600);
  const rows = [
    { group: 'UNCUT_FREE', kg: 1000, pcs: 5, section: 'Flat 50x6', hold: null },
    { group: 'UNCUT_ASSIGNED', kg: 94.2, pcs: 10, section: 'Flat 40x5', hold: null, poNumber: 'N926Y-00023' },
    { group: 'UNCUT_ASSIGNED', kg: 50, pcs: 2, section: 'Flat 40x5', hold: 'On hold – proposed for an order, waiting for approval' },
  ];
  const as = rowsOfFilter(rows, stockFilterOf('as'));
  assert.deepEqual(as.map((r) => r.kg), [94.2]);
  const hold = rowsOfFilter(rows, stockFilterOf('hold'));
  assert.deepEqual(hold.map((r) => r.kg), [50], 'an assigned row on hold is listed under On hold');
  const f = stockFigures(rows);
  assert.equal(f.totalKg, 1144.2);
  assert.equal(f.assignedKg, 94.2);
  assert.equal(f.holdKg, 50);
  // Every row in exactly one of free / assigned / hold chips: chip totals = tile.
  const chips = ['un', 'of', 'as', 'rd', 'sf', 'hold'].map((k) => rowsOfFilter(rows, stockFilterOf(k)).reduce((a, r) => a + r.kg, 0));
  assert.equal(Math.round(chips.reduce((a, b) => a + b, 0) * 1000) / 1000, f.totalKg);
  assert.ok(STOCK_FILTERS.find((x) => x.key === 'hold')!.groups!.includes('UNCUT_ASSIGNED'));
});
