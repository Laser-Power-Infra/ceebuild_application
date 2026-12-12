import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BarPattern, IndentPlan } from '../src/lib/planning/cutting';
import {
  NOT_ORDERED,
  applySupplierRule,
  itemOfMark,
  lengthTypeOf,
  matchReceipts,
  orderStatus,
  orderedRatesBySection,
  orderedToLabel,
  stockLineKg,
  stockTonnage,
  summariseIndent,
  supplierLength,
  type OrderedTo,
  type SummaryLine,
} from '../src/lib/planning/indentView';
import { applyFilters, sumOf } from '../src/lib/tableFilter';
import { computePoProgress, type PoProgressInput } from '../src/lib/costing/poProgress';

const aanchal: OrderedTo = { kind: 'SUPPLIER', name: 'Aanchal', ref: null, date: '2026-11-28', rate: 49.8, bars: null, rev: 'Rev 7', note: 'awaiting confirmation' };
const avirup: OrderedTo = { kind: 'LOCAL_PURCHASE', name: 'Avirup', ref: null, date: null, rate: null, bars: null, rev: null, note: 'rate awaited' };

test('"Ordered to" labels as Puja writes them', () => {
  assert.equal(orderedToLabel(aanchal), 'Ordered to Aanchal (Rev 7, 28-11-2026, awaiting confirmation)');
  assert.equal(orderedToLabel(avirup), 'Local purchase – Avirup (rate awaited)');
  assert.equal(orderedToLabel({ ...NOT_ORDERED, kind: 'QUOTE_AWAITED', name: 'Aanchal' }), 'Quote awaited – Aanchal');
  assert.equal(orderedToLabel({ ...NOT_ORDERED, kind: 'STOCK' }), 'From stock');
  assert.equal(orderedToLabel(NOT_ORDERED), 'Not yet ordered');
  // Routed by rule only (no PO): to buy, never "Ordered to" (Minmoy 11-12-2026).
  assert.equal(orderedToLabel({ ...NOT_ORDERED, kind: 'SUPPLIER', name: 'Aanchal', rate: 49.8, note: 'routed by rule – quote 28-11-2026, PO to be placed' }), 'To buy – Aanchal (PO not placed yet; rate from quote 28-11-2026)');
});

test('order status: not ordered -> ordered -> partly received -> received', () => {
  assert.equal(orderStatus('NOT_ORDERED', 10, 0), 'NOT_ORDERED');
  assert.equal(orderStatus('QUOTE_AWAITED', 10, 0), 'NOT_ORDERED');
  assert.equal(orderStatus('SUPPLIER', 10, 0), 'ORDERED');
  assert.equal(orderStatus('LOCAL_PURCHASE', 10, 4), 'PARTLY_RECEIVED');
  assert.equal(orderStatus('SUPPLIER', 10, 12), 'RECEIVED');
  assert.equal(orderStatus('STOCK', 10, 0), 'FROM_STOCK');
});

test('receipts matched against the supplier order: short / excess / not on the indent', () => {
  const lines = [
    { id: 1, sectionKey: 'ISMC100X50', barLengthMm: 4400, orderedBars: 100, kind: 'SUPPLIER' as const, supplier: 'Aanchal' },
    { id: 2, sectionKey: 'FLAT45X5', barLengthMm: 5856, orderedBars: 50, kind: 'LOCAL_PURCHASE' as const, supplier: 'Avirup' },
  ];
  const lot = (id: number, sectionKey: string, len: number, nos: number, decision = 'ACCEPTED') => ({ id, sectionKey, orderedLengthMm: len, nos, wtKg: nos * 10, supplier: 'Aanchal Ispat Limited', decision });
  const r = matchReceipts(lines, [lot(1, 'ISMC100X50', 4400, 60), lot(2, 'ISMC100X50', 4400, 50), lot(3, 'FLAT45X5', 5856, 20), lot(4, 'ISA50X50X6', 5000, 5), lot(5, 'FLAT45X5', 5856, 30, 'REJECTED')]);
  assert.equal(r.byLine.get(1)!.receivedBars, 110);
  assert.equal(r.byLine.get(1)!.flag, 'EXCESS');
  assert.equal(r.byLine.get(1)!.receivedKg, 1100);
  assert.equal(r.byLine.get(2)!.receivedBars, 20);
  assert.equal(r.byLine.get(2)!.flag, 'SHORT');
  assert.equal(r.byLot.get(2)!.flag, 'EXCESS');
  assert.equal(r.byLot.get(3)!.flag, 'SHORT');
  assert.equal(r.byLot.get(4)!.flag, 'NOT_ON_INDENT');
  assert.equal(r.byLot.get(5)!.lineIds.length, 0);
});

test('supplier rule: custom lengths round up to 100 mm, bars over 7 m flagged', () => {
  const rule = { stepMm: 100, maxBarMm: 7000 };
  assert.deepEqual(supplierLength(5670, 'CUSTOM', rule), { lengthMm: 5700, extraMm: 30, overMax: false, fullLength: false });
  assert.deepEqual(supplierLength(6000, 'STANDARD', rule), { lengthMm: 6000, extraMm: 0, overMax: false, fullLength: false });
  // Puja 30-11: a one-piece member over 7 m is a full-length single piece (allowed, flagged); a multi-piece bar over 7 m is overMax.
  assert.deepEqual(supplierLength(11010, 'OVERLENGTH', rule), { lengthMm: 11100, extraMm: 90, overMax: false, fullLength: true });
  assert.deepEqual(supplierLength(7050, 'CUSTOM', rule), { lengthMm: 7100, extraMm: 50, overMax: true, fullLength: false });
  assert.deepEqual(supplierLength(5670, 'CUSTOM', { stepMm: 0, maxBarMm: 0 }), { lengthMm: 5670, extraMm: 0, overMax: false, fullLength: false });
});

test('applySupplierRule rounds custom lines and patterns, recomputes weight', () => {
  const plan: IndentPlan = {
    strategy: 'MIXED',
    lines: [{ sectionKey: 'FLAT30X3', sectionLabel: 'Flat 30x3', barLengthMm: 5278, lineType: 'CUSTOM', forMark: 'A/911', piecesPerBar: 7, bars: 10, bufferBars: 0, kgPerM: 0.71, wtKg: 37.474 }],
    patterns: [{ sectionKey: 'FLAT30X3', sectionLabel: 'Flat 30x3', barLengthMm: 5278, lineType: 'CUSTOM', cuts: Array(7).fill({ markNo: 'A/911', lengthMm: 754 }), count: 10, offcutMm: 0 }],
    sections: [{ sectionKey: 'FLAT30X3', sectionLabel: 'Flat 30x3', bars: 10, bufferBars: 0, wtKg: 37.474, barWtKg: 37.474, netKg: 37.474, scrapKg: 0, yieldPct: 100 }],
    totals: { bars: 10, bufferBars: 0, wtKg: 37.474, barWtKg: 37.474, netKg: 37.474, scrapKg: 0, yieldPct: 100 },
    warnings: [],
  };
  const out = applySupplierRule(plan, { stepMm: 100, maxBarMm: 7000 }, { FLAT30X3: { label: 'Flat 30x3', kgPerM: 0.71, maxBarMm: null } });
  assert.equal(out.lines[0].barLengthMm, 5300);
  assert.equal(out.patterns[0].offcutMm, 22);
  assert.equal(out.lines[0].wtKg, 37.63);
  assert.equal(out.totals.wtKg, 37.63);
  assert.ok(out.totals.scrapKg > 0);
  assert.equal(applySupplierRule(plan, { stepMm: 0, maxBarMm: 0 }, {}), plan);
});

test('length type and item of a mark', () => {
  assert.equal(lengthTypeOf('CUSTOM', 5278), 'CUSTOM');
  assert.equal(lengthTypeOf('STANDARD', 6000), 'STANDARD_6M');
  assert.equal(lengthTypeOf('STANDARD', 12000), 'FULL_LENGTH');
  assert.equal(lengthTypeOf('OVERLENGTH', 8650), 'FULL_LENGTH');
  assert.equal(lengthTypeOf('STOCK', 6000, 'FULL'), 'STORE_STOCK');
  assert.equal(lengthTypeOf('STOCK', 1800, 'OFFCUT'), 'OFFCUT');
  assert.equal(itemOfMark('EPC-PD-2023-HT-022/911'), 'EPC-PD-2023-HT-022');
  assert.equal(itemOfMark('R07'), 'R07');
});

test('section-wise summary: lengths, source split, scrap, ordered value, item split, old stock', () => {
  const pat = (barLengthMm: number, lineType: BarPattern['lineType'], cuts: [string, number][], count: number, offcutMm: number): BarPattern => ({
    sectionKey: 'FLAT30X3',
    sectionLabel: 'Flat 30x3',
    barLengthMm,
    lineType,
    cuts: cuts.map(([markNo, lengthMm]) => ({ markNo, lengthMm })),
    count,
    offcutMm,
  });
  const line = (id: number, barLengthMm: number, lineType: SummaryLine['lineType'], bars: number, ordered: OrderedTo): SummaryLine => ({
    id,
    sectionKey: 'FLAT30X3',
    sectionLabel: 'Flat 30x3',
    barLengthMm,
    lineType,
    forMark: null,
    piecesPerBar: lineType === 'CUSTOM' ? 7 : null,
    bars,
    bufferBars: 0,
    kgPerM: 1,
    wtKg: (barLengthMm / 1000) * bars,
    ordered,
    receivedBars: 0,
  });
  const s = summariseIndent({
    order: { orderId: 2, poNumber: 'PO/112', client: 'Lanarsy' },
    lines: [line(1, 5278, 'CUSTOM', 10, avirup), line(2, 6000, 'STANDARD', 2, { ...aanchal, rate: 50 })],
    patterns: [
      pat(5278, 'CUSTOM', Array(7).fill(['D-1/911', 754]), 10, 0),
      pat(6000, 'STANDARD', [['D-1/911', 754], ['D-2/912', 2000], ['D-2/912', 2000]], 2, 1246),
      pat(1800, 'STOCK', [['D-2/912', 1500]], 3, 300),
    ],
    stock: [{ sectionKey: 'FLAT30X3', sectionLabel: 'Flat 30x3', lengthMm: 1800, nos: 5, pieces: 3, barsUsed: 3, note: 'store#16 (offcuts)', stockId: 16, kind: 'OFFCUT' }],
    sections: { FLAT30X3: { kgPerM: 1 } },
    rule: { stepMm: 0, maxBarMm: 0 },
  });
  assert.equal(s.sections.length, 1);
  const b = s.sections[0];
  assert.deepEqual(
    b.rows.map((r) => [r.lengthType, r.source, r.pcs, r.bars, r.piecesPerBar]),
    [
      ['CUSTOM', 'NEW', 70, 10, 7],
      ['STANDARD_6M', 'NEW', 6, 2, 3],
      ['OFFCUT', 'STOCK', 3, 3, 1],
    ],
  );
  assert.equal(b.rows[1].scrapKg, 2.492);
  assert.equal(b.rows[1].orderValue, 600);
  assert.equal(b.rows[0].orderValue, null);
  assert.deepEqual(b.rows[0].orderedTo, ['Local purchase – Avirup (rate awaited)']);
  assert.equal(b.stockKg, 5.4);
  assert.equal(b.newKg, 64.78);
  assert.equal(b.rows[2].marks[0].markNo, 'D-2/912');
  assert.equal(s.stockUsed[0].ref, 'Store #16');
  assert.equal(s.stockUsedKg, 5.4);
  assert.equal(s.tonnage[0].requiredKg, 70.18);
  const d1 = s.items.find((i) => i.item === 'D-1')!;
  assert.deepEqual([d1.pcsCustom, d1.pcsStandard, d1.pcsStock, d1.customPerBar], [70, 2, 0, [7]]);
  const d2 = s.items.find((i) => i.item === 'D-2')!;
  assert.deepEqual([d2.pcsCustom, d2.pcsStandard, d2.pcsStock], [0, 4, 3]);
  assert.equal(d2.stockNetKg, 4.5);
  const av = s.bySupplier.find((x) => x.supplier === 'Local purchase – Avirup')!;
  assert.equal(av.value, null);
  assert.equal(s.bySupplier.find((x) => x.supplier === 'Aanchal')!.value, 600);
});

test('store stock tonnage: per line, per section, in store and reserved', () => {
  assert.equal(stockLineKg(6000, 10, 7.9), 474);
  assert.equal(stockLineKg(6000, 10, null), 0);
  const t = stockTonnage(
    [
      { sectionKey: 'ISMC100X50', lengthMm: 1800, qty: 476, reservedNos: 16, active: true },
      { sectionKey: 'ISMC100X50', lengthMm: 800, qty: 36, reservedNos: 50, active: true },
      { sectionKey: 'ISMC100X50', lengthMm: 6000, qty: 5, reservedNos: 0, active: false },
      { sectionKey: 'FLAT65X6', lengthMm: 6000, qty: 27, reservedNos: 0, active: true },
    ],
    { ISMC100X50: 9.56 },
  );
  const ch = t.sections.find((s) => s.sectionKey === 'ISMC100X50')!;
  assert.equal(ch.inStoreKg, 8466.336);
  assert.equal(ch.reservedKg, 550.656);
  assert.equal(ch.reservedNos, 52);
  assert.equal(t.sections.find((s) => s.sectionKey === 'FLAT65X6')!.noKgm, true);
  assert.equal(t.inStoreKg, 8466.336);
});

test('ordered rate per section (weighted) and its use as RM cost in PO progress', () => {
  const r = orderedRatesBySection([
    { sectionKey: 'ISMC100X50', kg: 1000, rate: 49.8, ref: 'IND-2-2 Aanchal' },
    { sectionKey: 'ISMC100X50', kg: 1000, rate: 50.2, ref: 'IND-2-3 Aanchal' },
    { sectionKey: 'FLAT45X5', kg: 500, rate: null, ref: 'local' },
  ]);
  assert.equal(r.ISMC100X50.rate, 50);
  assert.equal(r.FLAT45X5, undefined);

  const input: PoProgressInput = {
    asOf: '2026-11-30',
    rates: [{ id: 1, kind: 'RM_RATE', subject: 'ISMC100X50', value: 60, unit: 'Rs/kg', effectiveFrom: '2026-01-01' }],
    galvanised: false,
    destState: null,
    planned: [{ sectionKey: 'ISMC100X50', kg: 2000 }],
    plannedFallbackKg: 0,
    sectionKgm: { ISMC100X50: 9.56 },
    receipts: [{ lotId: 1, receiptNo: 'GRN1', date: '2026-11-29', sectionKey: 'ISMC100X50', decision: 'ACCEPTED', wtKg: 1000, measuredLengthMm: 4400, nos: 20, debitAmount: null }],
    orderedRm: { ISMC100X50: { rate: 49.8, ref: 'IND-2-2 ordered to Aanchal' } },
    stockPulls: [],
    produced: [],
    galvOut: [],
    galvIn: [],
    dispatches: [],
    invoices: [],
    fabPerKg: null,
    boPerKg: null,
    quotedVaPct: null,
    poLines: [],
    fallbackPoValue: 200000,
    deliveryDue: null,
    paymentTermsDays: 60,
  };
  const p = computePoProgress(input);
  const rm = p.items.find((i) => i.category === 'RM' && i.basis === 'ACTUAL')!;
  assert.equal(rm.amount, 49800);
  const etc = p.items.find((i) => i.category === 'RM' && i.basis === 'ETC')!;
  assert.equal(etc.amount, 49800);
  const noOrder = computePoProgress({ ...input, orderedRm: undefined });
  assert.equal(noOrder.items.find((i) => i.category === 'RM' && i.basis === 'ACTUAL')!.amount, 60000);
});

test('table filters combine and totals follow the filtered rows', () => {
  const rows = [
    { s: 'ISMC 100x50', len: 4400, bars: 400, items: ['HT-010', 'HT-011'] },
    { s: 'ISMC 100x50', len: 11010, bars: 8, items: ['HT-030'] },
    { s: 'Flat 30x3', len: 5278, bars: 327, items: ['HT-022'] },
  ];
  const cols = [
    { key: 's', value: (r: (typeof rows)[number]) => r.s },
    { key: 'len', value: (r: (typeof rows)[number]) => r.len },
    { key: 'item', value: (r: (typeof rows)[number]) => r.items.join(', '), values: (r: (typeof rows)[number]) => r.items },
  ];
  const st = { selects: { s: 'ISMC 100x50' }, ranges: {}, toggles: {}, search: '' };
  assert.equal(applyFilters(rows, cols, st).length, 2);
  const full = [{ key: 'full', test: (r: (typeof rows)[number]) => r.len > 7000 }];
  assert.deepEqual(applyFilters(rows, cols, { ...st, toggles: { full: true } }, full).map((r) => r.len), [11010]);
  assert.equal(applyFilters(rows, cols, { ...st, selects: { item: 'HT-011' } }).length, 1);
  const ranged = applyFilters(rows, cols, { selects: {}, ranges: { len: { min: '5000', max: '' } }, toggles: {}, search: '' });
  assert.equal(sumOf(ranged, (r) => r.bars), 335);
  assert.equal(applyFilters(rows, cols, { selects: {}, ranges: {}, toggles: {}, search: 'flat' }).length, 1);
});
