// Already cut netted off the RM indent (Puja 11-12-2026: OZ26D08-001 "generate the primary indent net of stock already
// cut … show line-wise: section, length, required, from stock, already cut, to buy"). Pure part: src/lib/rm/alreadyCut.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BarPattern, PlanPiece } from '../src/lib/planning/cutting';
import { NOT_ORDERED, summariseIndent, type SummaryLine } from '../src/lib/planning/indentView';
import { alreadyCutByMark, alreadyCutWarning, balanceTotals, cutMarkKey, netAlreadyCut, pieceBalance } from '../src/lib/rm/alreadyCut';
import { REGISTER_EXCEL_HEAD, registerExcelRow, registerRows, registerTotals, statusCounts, type RegisterLineIn } from '../src/lib/rm/indentRegister';
import { checkIndent } from '../src/lib/rm/indentCheck';

const KGM: Record<string, number> = { ISA75X75X6: 6.8, FLAT50X6: 2.355 };
const kgPerM = (sk: string) => KGM[sk] ?? 0;
const piece = (markNo: string, sectionKey: string, lengthMm: number, qty: number): PlanPiece => ({ markNo, sectionKey, lengthMm, qty });

test('netting per mark + length in BOM order: a mark with two lengths, the cut pieces go against its BOM lines in order', () => {
  const pieces = [piece('A1', 'ISA75X75X6', 1200, 10), piece('A1', 'ISA75X75X6', 900, 10), piece('B2', 'FLAT50X6', 500, 4)];
  const r = netAlreadyCut(pieces, new Map([['A1', 15]]), [], kgPerM, () => 'Angle 75x75x6');
  assert.deepEqual(
    r.cut.map((c) => [c.markNo, c.lengthMm, c.pcs, c.kg, c.sectionLabel]),
    [
      ['A1', 1200, 10, 81.6, 'Angle 75x75x6'],
      ['A1', 900, 5, 30.6, 'Angle 75x75x6'],
    ],
  );
  assert.deepEqual(
    r.pieces.map((p) => [p.markNo, p.lengthMm, p.qty]),
    [
      ['A1', 900, 5],
      ['B2', 500, 4],
    ],
  );
});

test('never below 0: more cut than the BOM nets the BOM only, a negative net (corrections / moved out) nets nothing', () => {
  const pieces = [piece('A1', 'ISA75X75X6', 1200, 10), piece('C3', 'FLAT50X6', 700, 6)];
  const r = netAlreadyCut(pieces, new Map([['A1', 50], ['C3', -3]]), [], kgPerM);
  assert.deepEqual(r.cut.map((c) => [c.markNo, c.pcs]), [['A1', 10]]);
  assert.deepEqual(r.pieces.map((p) => [p.markNo, p.qty]), [['C3', 6]]);
  assert.ok(r.pieces.every((p) => p.qty > 0));
});

test('counted once: pieces netted as from stock / received bars come off the cut count (approved cut piece = a "From stock" cutting entry)', () => {
  // Mark A1: 30 in the BOM, 4 from an approved cut-piece allocation (already booked as a "From stock" cutting entry) and
  // 6 nested on received bars were netted before; the cut count is 15 (incl. those 4) -> already cut 15 - (4 + 6) = 5.
  const left = [piece('A1', 'ISA75X75X6', 1200, 20)];
  const r = netAlreadyCut(left, new Map([['A1', 15]]), [{ markNo: 'A1', pcs: 4 }, { markNo: 'a1 ', pcs: 6 }], kgPerM);
  assert.deepEqual(r.cut.map((c) => c.pcs), [5]);
  assert.equal(r.pieces[0].qty, 15);
  // Cut fewer than the pieces already netted: nothing more comes off.
  const r2 = netAlreadyCut(left, new Map([['A1', 6]]), [{ markNo: 'A1', pcs: 4 }, { markNo: 'A1', pcs: 6 }], kgPerM);
  assert.equal(r2.cut.length, 0);
  assert.equal(r2.pieces[0].qty, 20);
  // Mark key = upper(btrim(mark_no)) as in the cutting count.
  assert.equal(cutMarkKey('  a1 '), 'A1');
});

test('warning names the marks and the MT', () => {
  const r = netAlreadyCut([piece('A1', 'ISA75X75X6', 1200, 10)], new Map([['A1', 4]]), [], kgPerM);
  const w = alreadyCutWarning(r.cut)!;
  assert.match(w, /^Already cut: A1 1200 mm × 4 – 4 pcs \/ 0\.033 MT/);
  assert.match(w, /counted once/);
  assert.equal(alreadyCutWarning([]), null);
});

// BOM: A1 Angle 75 1200 mm × 30, B2 Flat 50x6 2000 mm × 10. From stock: A1 × 4 (approved allocation), A1 × 6 (received
// bars), B2 × 4 (store stock nested by the planner). Already cut: A1 × 5. To buy: A1 × 15, B2 × 6.
const patterns: BarPattern[] = [
  { sectionKey: 'ISA75X75X6', sectionLabel: 'Angle 75x75x6', barLengthMm: 6020, lineType: 'CUSTOM', cuts: Array(5).fill({ markNo: 'A1', lengthMm: 1200 }), count: 3, offcutMm: 5 },
  { sectionKey: 'FLAT50X6', sectionLabel: 'Flat 50x6', barLengthMm: 4100, lineType: 'STOCK', cuts: [{ markNo: 'B2', lengthMm: 2000 }, { markNo: 'B2', lengthMm: 2000 }], count: 2, offcutMm: 97 },
  { sectionKey: 'FLAT50X6', sectionLabel: 'Flat 50x6', barLengthMm: 6000, lineType: 'STANDARD', cuts: [{ markNo: 'B2', lengthMm: 2000 }, { markNo: 'B2', lengthMm: 2000 }, { markNo: 'B2', lengthMm: 2000 }], count: 2, offcutMm: 0 },
] as BarPattern[];
const fromStock = [{ markNo: 'A1', lengthMm: 1200, pcs: 4, sectionKey: 'ISA75X75X6', source: 'Cut piece ISA75X75X6 1200 mm' }];
const received = [{ lotId: 9, source: 'Received lot – Aanchal 05-12-2026', sectionKey: 'ISA75X75X6', sectionLabel: 'Angle 75x75x6', lengthMm: 5000, bars: 84, barsUsed: 2, pieces: [{ markNo: 'A1', lengthMm: 1200, pcs: 6 }] }];
const alreadyCut = [{ markNo: 'A1', sectionKey: 'ISA75X75X6', sectionLabel: 'Angle 75x75x6', lengthMm: 1200, pcs: 5, kg: 40.8 }];

test('line-wise balance: required = from stock + already cut + to buy, per section + cut length (= the BOM)', () => {
  const rows = pieceBalance({ patterns, fromStock, received, alreadyCut, kgPerM: KGM });
  assert.deepEqual(
    rows.map((r) => [r.sectionLabel, r.lengthMm, r.marks, r.requiredPcs, r.fromStockPcs, r.alreadyCutPcs, r.toBuyPcs]),
    [
      ['Angle 75x75x6', 1200, ['A1'], 30, 10, 5, 15],
      ['Flat 50x6', 2000, ['B2'], 10, 4, 0, 6],
    ],
  );
  for (const r of rows) {
    assert.equal(r.requiredPcs, r.fromStockPcs + r.alreadyCutPcs + r.toBuyPcs);
    assert.ok(Math.abs(r.requiredKg - (r.fromStockKg + r.alreadyCutKg + r.toBuyKg)) < 0.01);
  }
  assert.deepEqual([rows[0].requiredKg, rows[0].alreadyCutKg, rows[0].toBuyKg], [244.8, 40.8, 122.4]);
  const t = balanceTotals(rows);
  assert.deepEqual([t.requiredPcs, t.fromStockPcs, t.alreadyCutPcs, t.toBuyPcs], [40, 14, 5, 21]);
});

test('summary + RM indent register: an "Already cut" row, required = from stock + already cut + to buy, Excel column', () => {
  const lines = [
    { id: 1, sectionKey: 'ISA75X75X6', sectionLabel: 'Angle 75x75x6', barLengthMm: 6020, lineType: 'CUSTOM', forMark: 'A1', piecesPerBar: 5, bars: 3, bufferBars: 0, kgPerM: 6.8, wtKg: 122.808, ordered: NOT_ORDERED, receivedBars: 0 },
  ] as SummaryLine[];
  const s = summariseIndent({ order: { orderId: 29, poNumber: 'OZ26D08-001', client: null }, rule: { stepMm: 0, maxBarMm: 0 }, lines, patterns: patterns.slice(0, 1), stock: [], sections: { ISA75X75X6: { kgPerM: 6.8 } }, fromStock, received, alreadyCut });
  const cut = s.sections[0].rows.find((r) => r.source === 'CUT')!;
  assert.deepEqual([cut.lengthType, cut.pcs, cut.kg, cut.cutKg, cut.stockKg, cut.buyKg, cut.sectionLabel], ['ALREADY_CUT', 5, 40.8, 40.8, 0, 0, 'Angle 75x75x6']);
  assert.equal(s.sections[0].rows[s.sections[0].rows.length - 1].source, 'CUT');
  const ton = s.tonnage[0];
  assert.equal(ton.cutKg, 40.8);
  assert.equal(ton.requiredKg, Math.round((ton.stockKg + ton.cutKg + ton.buyKg) * 1000) / 1000);
  assert.equal(s.totals.cutKg, 40.8);
  assert.equal(s.items[0].pcsCut, 5);
  assert.deepEqual(s.balance.map((r) => [r.requiredPcs, r.fromStockPcs, r.alreadyCutPcs, r.toBuyPcs]), [[30, 10, 5, 15]]);

  const regLines = lines.map((l) => ({ ...l, orderedByName: null, orderedAt: null, status: 'NOT_ORDERED', receivedKg: 0, marks: ['A1'], deliveryDate: null })) as unknown as RegisterLineIn[];
  const rows = registerRows({ orderId: 29, poNumber: 'OZ26D08-001', indentId: 7, indentNo: 'IND-29-2', kind: 'PRIMARY', status: 'DRAFT', createdByName: 'Puja Agarwal', createdAt: '2026-12-11T06:00:00.000Z', lines: regLines, summaryRows: s.sections.flatMap((x) => x.rows), orderHold: null });
  const c = rows.find((r) => r.status === 'Already cut')!;
  assert.deepEqual([c.qty, c.qtyUnit, c.qtyAlreadyCut, c.qtyFromStock, c.qtyToBuy, c.requiredKg, c.alreadyCutKg, c.fromStockKg, c.toBuyKg, c.marks], [5, 'pcs', 5, 0, 0, 40.8, 40.8, 0, 0, ['A1']]);
  assert.equal(statusCounts(rows)['Already cut'], 1);
  const t = registerTotals(rows);
  assert.equal(t.requiredKg, Math.round((t.fromStockKg + t.alreadyCutKg + t.toBuyKg) * 1000) / 1000);
  assert.deepEqual([t.requiredKg, t.fromStockKg, t.alreadyCutKg, t.toBuyKg], [s.totals.requiredKg, s.totals.stockKg, s.totals.cutKg, s.totals.buyKg]);
  const x = registerExcelRow(c);
  assert.equal(x.length, REGISTER_EXCEL_HEAD.length);
  assert.equal(x[REGISTER_EXCEL_HEAD.indexOf('Already cut (kg)')], 40.8);
  // Hold still wins over the supply status.
  const held = registerRows({ orderId: 29, poNumber: 'OZ26D08-001', indentId: 7, indentNo: 'IND-29-2', kind: 'PRIMARY', status: 'DRAFT', createdByName: null, createdAt: null, lines: regLines, summaryRows: s.sections.flatMap((x2) => x2.rows), orderHold: 'On hold' });
  assert.deepEqual([held.find((r) => r.supplyStatus === 'Already cut')!.status], ['Hold']);
});

test('R96 indent check: a mark fully cut already is no false miss; a mark short is still a miss', () => {
  const bom = [
    { markNo: 'A1', sectionKey: 'ISA75X75X6', lengthMm: 1200, qtyPerSet: 1, sets: 30, totalQty: 30 },
    { markNo: 'B2', sectionKey: 'FLAT50X6', lengthMm: 2000, qtyPerSet: 1, sets: 10, totalQty: 10 },
  ];
  const cuts = [{ markNo: 'A1', sectionKey: 'ISA75X75X6', lengthMm: 1200, pcs: 15 }];
  const covered = new Map<string, number>();
  for (const s of [{ markNo: 'A1', pcs: 15 }, ...alreadyCutByMark([{ markNo: 'B2', pcs: 10 }])]) covered.set(s.markNo, (covered.get(s.markNo) ?? 0) + s.pcs);
  assert.deepEqual(checkIndent(bom, cuts, null, covered).misses, []);
  // Without the already-cut pieces B2 had no indent line -> a miss (what blocked the issue before).
  const before = checkIndent(bom, cuts, null, new Map([['A1', 15]])).misses;
  assert.deepEqual(before.map((m) => [m.markNo, m.kind]), [['B2', 'NOT_IN_INDENT']]);
});
