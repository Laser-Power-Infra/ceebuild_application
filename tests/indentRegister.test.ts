import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BarPattern } from '../src/lib/planning/cutting';
import { NOT_ORDERED, summariseIndent, type OrderedTo, type SummaryInput, type SummaryLine } from '../src/lib/planning/indentView';
import {
  OT_FROM_STOCK,
  REGISTER_EXCEL_HEAD,
  currentIndentIds,
  isOrdered,
  lotAudit,
  orderedToKey,
  registerExcelRow,
  registerRows,
  registerTotals,
  statusCounts,
  supplyStatusOf,
  withoutPartyPo,
  type AuditFacts,
  type RegisterIndentIn,
  type RegisterLineIn,
} from '../src/lib/rm/indentRegister';

const HOLD = 'BOM/drawing on hold – awaiting client confirmation';
const aanchalRule: OrderedTo = { ...NOT_ORDERED, kind: 'SUPPLIER', name: 'Aanchal', rate: 49.8, note: 'routed by rule – quote 01-12-2026, PO to be placed' };
const noFacts: AuditFacts = { storeRows: [], storeLogs: [], allocations: [], lotShares: [] };

let nextId = 1;
function line(sectionKey: string, sectionLabel: string, barLengthMm: number, lineType: SummaryLine['lineType'], bars: number, kgPerM: number, ordered: OrderedTo, extra: Partial<RegisterLineIn> = {}): TestLine {
  return {
    id: nextId++,
    sectionKey,
    sectionLabel,
    barLengthMm,
    lineType,
    forMark: null,
    piecesPerBar: null,
    bars,
    bufferBars: 0,
    kgPerM,
    wtKg: Math.round((barLengthMm / 1000) * kgPerM * bars * 1000) / 1000,
    ordered,
    receivedBars: 0,
    orderedByName: ordered.kind === 'SUPPLIER' ? 'Supplier routing rule' : null,
    orderedAt: null,
    status: 'ORDERED',
    receivedKg: 0,
    marks: [],
    deliveryDate: null,
    ...extra,
  };
}

type TestLine = RegisterLineIn & SummaryLine;

function indent(over: Partial<RegisterIndentIn>, summary: Omit<SummaryInput, 'order' | 'rule' | 'lines'> & { lines: TestLine[] }): RegisterIndentIn {
  const s = summariseIndent({ order: { orderId: over.orderId ?? 1, poNumber: 'PO', client: null }, rule: { stepMm: 0, maxBarMm: 0 }, ...summary });
  return {
    orderId: 1,
    indentId: 1,
    indentNo: 'IND-1-1',
    kind: 'PRIMARY',
    status: 'ISSUED',
    createdByName: 'Satya',
    createdAt: '2026-12-10T05:00:00.000Z',
    lines: summary.lines,
    summaryRows: s.sections.flatMap((x) => x.rows),
    orderHold: null,
    ...over,
  };
}

test('current indents: ISSUED only (Puja 11-12-2026) – latest issued primary + issued supplementary; drafts / cancelled / legacy out', () => {
  const ids = currentIndentIds([
    { id: 1, orderId: 5, kind: 'PRIMARY', status: 'ISSUED' },
    { id: 2, orderId: 5, kind: 'PRIMARY', status: 'CANCELLED' },
    { id: 3, orderId: 5, kind: 'PRIMARY', status: 'DRAFT' },
    { id: 4, orderId: 5, kind: 'SUPPLEMENTARY', status: 'DRAFT' },
    { id: 5, orderId: 5, kind: 'SUPPLEMENTARY', status: 'ISSUED' },
    { id: 6, orderId: 5, kind: 'SUPPLEMENTARY', status: 'CANCELLED' },
    { id: 7, orderId: 5, kind: 'PRIMARY', status: 'LEGACY' },
    // Order 26 (N926Y-00023): IND-26-1 still a draft – not on the register at all; order 1: IND-1-2 a draft after IND-1-1 issued.
    { id: 8, orderId: 26, kind: 'PRIMARY', status: 'DRAFT' },
    { id: 9, orderId: 26, kind: 'PRIMARY', status: 'DRAFT' },
    { id: 11, orderId: 1, kind: 'PRIMARY', status: 'ISSUED' },
    { id: 12, orderId: 1, kind: 'PRIMARY', status: 'DRAFT' },
    { id: 20, orderId: 29, kind: 'SUPPLEMENTARY', status: 'ISSUED' },
  ]);
  assert.deepEqual(ids, [1, 5, 11, 20]);
  // Two issued primaries (an old one not cancelled): the latest only.
  assert.deepEqual(currentIndentIds([{ id: 30, orderId: 7, kind: 'PRIMARY', status: 'ISSUED' }, { id: 31, orderId: 7, kind: 'PRIMARY', status: 'ISSUED' }]), [31]);
  assert.deepEqual(currentIndentIds([{ id: 8, orderId: 26, kind: 'PRIMARY', status: 'DRAFT' }]), []);
});

test('a draft indent gives no register row (not on RM Indent, its tiles, totals or Excel)', () => {
  const l = line('FLAT40X5', 'Flat 40x5', 6000, 'STANDARD', 10, 1.57, NOT_ORDERED, { status: 'NOT_ORDERED' });
  const draft = indent({ orderId: 26, indentId: 10, indentNo: 'IND-26-1', status: 'DRAFT' }, { lines: [l], patterns: [], stock: [], sections: { FLAT40X5: { kgPerM: 1.57 } } });
  assert.deepEqual(registerRows(draft), []);
  const issued = registerRows({ ...draft, status: 'ISSUED' });
  assert.equal(issued.length, 1);
  assert.deepEqual(registerTotals(registerRows(draft)), { requiredKg: 0, fromStockKg: 0, alreadyCutKg: 0, toBuyKg: 0 });
  assert.equal(statusCounts(registerRows(draft)).All, 0);
});

test('supply status: met / part from stock, received, ordered (PO no. or set by a person), to buy (routing rule alone)', () => {
  const buy = (o: Partial<RegisterLineIn>) => ({ ordered: NOT_ORDERED, orderedByName: null, status: 'NOT_ORDERED' as const, closed: null, ...o });
  assert.equal(supplyStatusOf([], 120), 'Met from stock');
  assert.equal(supplyStatusOf([buy({})], 10), 'Part from stock');
  assert.equal(supplyStatusOf([buy({ status: 'RECEIVED' }), buy({ closed: 'SHORT_CLOSED', status: 'PARTLY_RECEIVED' })], 0), 'Received');
  assert.equal(supplyStatusOf([buy({ ordered: { ...aanchalRule, ref: 'R-PO-138' } })], 0), 'Ordered');
  assert.equal(supplyStatusOf([buy({ ordered: aanchalRule, orderedByName: 'Supplier routing rule' })], 0), 'To buy');
  assert.equal(supplyStatusOf([buy({ ordered: { ...NOT_ORDERED, kind: 'LOCAL_PURCHASE', name: 'Avirup' }, orderedByName: 'Purchase split rule' })], 0), 'To buy');
  assert.equal(isOrdered({ ordered: { ...NOT_ORDERED, kind: 'LOCAL_PURCHASE', name: 'Avirup' }, orderedByName: 'Minmoy', status: 'ORDERED' }), true);
  assert.equal(isOrdered({ ordered: NOT_ORDERED, orderedByName: null, status: 'PARTLY_RECEIVED' }), true);
  assert.equal(supplyStatusOf([buy({ ordered: { ...NOT_ORDERED, kind: 'HELD' } })], 0), 'To buy');
});

test('N926Y-00023 (order 26): IND-26-1 (once issued) on hold – every line shows as Hold with the reason; store #23 + #69 = met from stock', () => {
  const lines = [
    line('FLAT40X5', 'Flat 40x5', 6000, 'STANDARD', 900, 1.57, aanchalRule, { status: 'ORDERED', marks: ['M1', 'M2'] }),
    line('FLAT50X6', 'Flat 50x6', 6000, 'STANDARD', 4000, 2.355, aanchalRule, { status: 'ORDERED', marks: ['M3'] }),
    line('ISA40X40X5', 'ISA 40x40x5', 5400, 'CUSTOM', 3647, 2.95, aanchalRule, { status: 'ORDERED', forMark: 'M4' }),
  ];
  const pats: BarPattern[] = [{ sectionKey: 'FLAT50X6', sectionLabel: 'Flat 50x6', barLengthMm: 6000, lineType: 'STOCK', cuts: [{ markNo: 'M3', lengthMm: 2900 }, { markNo: 'M3', lengthMm: 2900 }], count: 27, offcutMm: 190 }];
  const ind = indent(
    { orderId: 26, indentId: 10, indentNo: 'IND-26-1', orderHold: `${HOLD}: awaiting client confirmation` },
    {
      lines,
      patterns: pats,
      stock: [
        { sectionKey: 'FLAT50X6', sectionLabel: 'Flat 50x6', lengthMm: 6000, nos: 17, pieces: 34, barsUsed: 17, note: 'store#23 (full bars)', stockId: 23, kind: 'FULL' },
        { sectionKey: 'FLAT50X6', sectionLabel: 'Flat 50x6', lengthMm: 6000, nos: 10, pieces: 20, barsUsed: 10, note: 'store#69 (full bars)', stockId: 69, kind: 'FULL' },
      ],
      sections: { FLAT40X5: { kgPerM: 1.57 }, FLAT50X6: { kgPerM: 2.355 }, ISA40X40X5: { kgPerM: 2.95 } },
    },
  );
  const rows = registerRows(ind, (ref, i) => lotAudit(ref, i, noFacts));
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.status === 'Hold' && r.holdReason?.startsWith(HOLD) && r.indentStatusLabel === 'Issued'));
  const stock = rows.find((r) => r.supplyStatus === 'Met from stock')!;
  assert.equal(stock.sectionLabel, 'Flat 50x6');
  assert.equal(stock.qty, 27);
  assert.equal(stock.fromStockKg, 381.51);
  assert.equal(stock.toBuyKg, 0);
  assert.deepEqual(stock.lots.map((l) => [l.lot, l.bars, l.pcs, l.assignedBy, l.basis]), [
    ['Store row #23', 17, 34, 'Satya', 'Planned on IND-26-1'],
    ['Store row #69', 10, 20, 'Satya', 'Planned on IND-26-1'],
  ]);
  // Routed by rule only, no PO: to buy (under the hold).
  assert.deepEqual(rows.filter((r) => r.lineIds.length).map((r) => [r.sectionLabel, r.supplyStatus]), [
    ['Flat 40x5', 'To buy'],
    ['Flat 50x6', 'To buy'],
    ['ISA 40x40x5', 'To buy'],
  ]);
  assert.deepEqual(rows.find((r) => r.sectionLabel === 'ISA 40x40x5')!.marks, ['M4']);
  // Same split as the order's summary (one calculation).
  const t = registerTotals(rows);
  const sum = ind.summaryRows.reduce((a, r) => ({ req: a.req + r.kg, st: a.st + r.stockKg, buy: a.buy + r.buyKg }), { req: 0, st: 0, buy: 0 });
  assert.equal(t.requiredKg, Math.round(sum.req * 1000) / 1000);
  assert.equal(t.fromStockKg, 381.51);
  assert.equal(t.toBuyKg, Math.round(sum.buy * 1000) / 1000);
  const c = statusCounts(rows);
  assert.equal(c.Hold, 4);
  assert.equal(c['Met from stock'], 0);
  assert.equal(c.All, 4);
});

test('OZ26D08-001 (order 29): supplementary IND-29-1 issued, three Flat 75x6 lengths all received', () => {
  const po = (extra: Partial<RegisterLineIn>) => ({ ...aanchalRule, ref: 'R-PO-201', ...extra.ordered });
  const lines = [5500, 5700, 5900].map((len, i) =>
    line('FLAT75X6', 'Flat 75x6', len, 'CUSTOM', [9, 19, 3][i], 3.533, po({}), { status: 'RECEIVED', orderedByName: 'Minmoy', receivedKg: 1, forMark: `F-${i + 1}` }),
  );
  const ind = indent({ orderId: 29, indentId: 20, indentNo: 'IND-29-1', kind: 'SUPPLEMENTARY' }, { lines, patterns: [], stock: [], sections: { FLAT75X6: { kgPerM: 3.533 } } });
  const rows = registerRows(ind);
  assert.deepEqual(
    rows.map((r) => [r.lengthMm, r.qty, r.status, r.indentStatusLabel, r.poRef]),
    [
      [5900, 3, 'Received', 'Issued', 'R-PO-201'],
      [5700, 19, 'Received', 'Issued', 'R-PO-201'],
      [5500, 9, 'Received', 'Issued', 'R-PO-201'],
    ],
  );
  assert.ok(rows.every((r) => r.fromStockKg === 0 && r.toBuyKg === r.requiredKg));
});

test('a line split by an approved stock assign: one row, part from stock, the store row with who / when; summary counts it as stock', () => {
  const kept = line('ISMC75X40', 'ISMC 75x40', 6000, 'STANDARD', 8, 6.8, { ...aanchalRule, ref: 'TPO-77' }, { orderedByName: 'Minmoy', status: 'ORDERED', deliveryDate: '2026-12-20' });
  const split = line('ISMC75X40', 'ISMC 75x40', 6000, 'STANDARD', 2, 6.8, { ...NOT_ORDERED, kind: 'STOCK', ref: 'Store row #12 (IND-5-STOCK)', bars: 2, note: 'From stock (approved) – backlog 3.10 split' }, {
    orderedByName: 'Puja Agarwal',
    orderedAt: '2026-12-09T10:00:00.000Z',
    status: 'FROM_STOCK',
  });
  const ind = indent({ orderId: 5, indentNo: 'IND-5-1' }, { lines: [kept, split], patterns: [], stock: [], sections: { ISMC75X40: { kgPerM: 6.8 } } });
  const rows = registerRows(ind);
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.status, 'Part from stock');
  assert.deepEqual([r.qty, r.qtyFromStock, r.qtyToBuy], [10, 2, 8]);
  assert.equal(r.fromStockKg, 81.6);
  assert.equal(r.toBuyKg, 326.4);
  assert.equal(r.poRef, 'TPO-77');
  assert.equal(r.deliveryDate, '2026-12-20');
  assert.deepEqual(
    r.lots.map((l) => [l.lot, l.bars, l.assignedAt, l.assignedBy, l.basis]),
    [['Store row #12 (IND-5-STOCK)', 2, '2026-12-09', 'Puja Agarwal', 'From stock (approved) – backlog 3.10 split']],
  );
  const sec = ind.summaryRows[0];
  assert.deepEqual([sec.kg, sec.stockKg, sec.buyKg], [408, 81.6, 326.4]);
  assert.equal(sec.stockRefs[0].stockId, 12);
});

test('received bars and approved allocations: met-from-stock rows, in the summary totals, with the audit trail', () => {
  const l1 = line('FLAT50X6', 'Flat 50x6', 6000, 'STANDARD', 10, 2.355, { ...aanchalRule, ref: 'R-PO-140' }, { orderedByName: 'Minmoy' });
  const ind = indent(
    { orderId: 31, indentNo: 'IND-31-2', indentId: 44 },
    {
      lines: [l1],
      patterns: [],
      stock: [],
      sections: { FLAT50X6: { kgPerM: 2.355 } },
      received: [{ lotId: 501, source: 'Received lot – Aanchal 04-12-2026, indent IND-30-1 (PO 112), Flat 50x6 6000 mm', sectionKey: 'FLAT50X6', sectionLabel: 'Flat 50x6', lengthMm: 6000, bars: 4, barsUsed: 3, pieces: [{ markNo: 'M9', lengthMm: 1900, pcs: 9 }] }],
      fromStock: [{ markNo: 'M7', lengthMm: 1200, pcs: 10, sectionKey: 'FLAT50X6', source: 'Store row #88 FLAT50X6 2500 mm (offcut)' }],
    },
  );
  const facts: AuditFacts = {
    ...noFacts,
    lotShares: [
      { lotId: 501, orderId: 31, basis: 'PRIORITY', reason: null, createdByName: 'system: lot allocation', createdAt: '2026-12-05T04:00:00.000Z' },
      { lotId: 501, orderId: 30, basis: 'INDENT', reason: null, createdByName: 'system', createdAt: '2026-12-05T04:00:00.000Z' },
    ],
    allocations: [{ orderId: 31, sourceKind: 'OFFCUT', sourceId: 88, reservedStockId: null, markNo: 'M-7', cutLengthMm: 1200, by: 'Puja Agarwal', at: '2026-12-08T06:00:00.000Z' }],
  };
  const rows = registerRows(ind, (ref, i) => lotAudit(ref, i, facts));
  const rec = rows.find((r) => r.lengthType.startsWith('Received'))!;
  const alloc = rows.find((r) => r.lengthType.startsWith('Approved'))!;
  assert.deepEqual([rec.status, rec.qty, rec.qtyUnit, rec.fromStockKg], ['Met from stock', 3, 'bars', 42.39]);
  assert.deepEqual(rec.lots.map((l) => [l.lot.slice(0, 22), l.assignedAt, l.assignedBy, l.basis]), [['Received lot – Aanchal', '2026-12-05', 'system: lot allocation', 'Lot allocation – given by priority']]);
  // Tracked by the indent no. only: the party PO no. of the lot's indent is not shown (lot name, ordered to).
  assert.equal(rec.lots[0].lot, 'Received lot – Aanchal 04-12-2026, indent IND-30-1, Flat 50x6 6000 mm');
  assert.ok(!rows.some((r) => `${r.orderedTo} ${r.lots.map((l) => l.lot).join(' ')}`.includes('PO 112')));
  assert.deepEqual([rec.orderedToKeys, alloc.orderedToKeys], [[OT_FROM_STOCK], [OT_FROM_STOCK]]);
  assert.deepEqual([alloc.status, alloc.qty, alloc.qtyUnit, alloc.fromStockKg, alloc.marks], ['Met from stock', 10, 'pcs', 28.26, ['M7']]);
  assert.deepEqual(alloc.lots.map((l) => [l.markNo, l.assignedAt, l.assignedBy, l.basis]), [['M7', '2026-12-08', 'Puja Agarwal', 'Approved stock allocation']]);
  // The order's summary shows the same split.
  const s = summariseIndent({
    order: { orderId: 31, poNumber: 'PO', client: null },
    rule: { stepMm: 0, maxBarMm: 0 },
    lines: [l1],
    patterns: [],
    stock: [],
    sections: { FLAT50X6: { kgPerM: 2.355 } },
    received: [{ lotId: 501, source: 'x', sectionKey: 'FLAT50X6', sectionLabel: 'Flat 50x6', lengthMm: 6000, bars: 4, barsUsed: 3, pieces: [{ markNo: 'M9', lengthMm: 1900, pcs: 9 }] }],
    fromStock: [{ markNo: 'M7', lengthMm: 1200, pcs: 10, sectionKey: 'FLAT50X6', source: 'y' }],
  });
  const t = registerTotals(rows);
  assert.deepEqual([t.requiredKg, t.fromStockKg, t.toBuyKg], [s.totals.requiredKg, s.totals.stockKg, s.totals.buyKg]);
  assert.equal(s.totals.stockKg, 70.65);
  assert.equal(s.stockUsed.length, 2);
  assert.equal(s.items.find((i) => i.item === 'M7')!.pcsStock, 10);
});

test('store lot audit: approved allocation, edit_logs of the assign / issue (IND-26-1 never IND-26-10), the split-off row, else planned', () => {
  const ind = { orderId: 26, indentNo: 'IND-26-1', status: 'ISSUED' as const, createdByName: 'Satya', createdAt: '2026-12-01T05:00:00.000Z' };
  const ref = (stockId: number) => ({ kind: 'STORE' as const, ref: `Store row #${stockId}`, stockId, lotId: null, lengthMm: 6000, bars: 5, pcs: 10, kg: 70.65, markNo: null, assigned: false });
  const facts: AuditFacts = {
    allocations: [{ orderId: 26, sourceKind: 'FREE_BAR', sourceId: 40, reservedStockId: null, markNo: 'M1', cutLengthMm: 2900, by: 'Puja Agarwal', at: '2026-12-02T05:00:00.000Z' }],
    storeRows: [{ id: 51, note: 'Assigned from stock row #50', reservedIndentNo: 'IND-26-STOCK', createdByName: 'Puja Agarwal', createdAt: '2026-12-03T05:00:00.000Z' }],
    storeLogs: [
      { recordId: 50, newValue: '5 bar(s) to IND-26-STOCK (approved: ok)', userName: 'Puja Agarwal', createdAt: '2026-12-03T05:00:00.000Z' },
      { recordId: 60, newValue: '0 (5 used by indent IND-26-10)', userName: 'Kalyan', createdAt: '2026-12-04T05:00:00.000Z' },
      { recordId: 61, newValue: '0 (5 used by indent IND-26-1)', userName: 'Kalyan', createdAt: '2026-12-04T05:00:00.000Z' },
    ],
    lotShares: [],
  };
  assert.deepEqual(lotAudit(ref(40), ind, facts), { at: '2026-12-02', by: 'Puja Agarwal', basis: 'Approved stock allocation' });
  assert.deepEqual(lotAudit(ref(51), ind, facts), { at: '2026-12-03', by: 'Puja Agarwal', basis: 'Assigned to the order (approved)' });
  assert.deepEqual(lotAudit(ref(61), ind, facts), { at: '2026-12-04', by: 'Kalyan', basis: 'Reserved on issue of IND-26-1' });
  assert.deepEqual(lotAudit(ref(60), ind, facts), { at: '2026-12-01', by: 'Satya', basis: 'Planned on IND-26-1' });
});

test('Excel row: same columns as the head, lots joined', () => {
  const split = line('ISMC75X40', 'ISMC 75x40', 6000, 'STANDARD', 2, 6.8, { ...NOT_ORDERED, kind: 'STOCK', ref: 'Store row #12 (IND-5-STOCK)', bars: 2 }, { orderedByName: 'Puja Agarwal', orderedAt: '2026-12-09T10:00:00.000Z', status: 'FROM_STOCK' });
  const ind = indent({ orderId: 5, indentNo: 'IND-5-1', orderHold: HOLD }, { lines: [split], patterns: [], stock: [], sections: {} });
  const [r] = registerRows(ind);
  const x = registerExcelRow(r);
  assert.equal(x.length, REGISTER_EXCEL_HEAD.length);
  const col = (h: (typeof REGISTER_EXCEL_HEAD)[number]) => x[REGISTER_EXCEL_HEAD.indexOf(h)];
  assert.equal(col('Status'), 'Hold');
  assert.equal(col('Supply status'), 'Met from stock');
  assert.equal(col('Stock lot(s)'), 'Store row #12 (IND-5-STOCK)');
  assert.equal(col('Date assigned'), '09-12-2026');
  assert.equal(col('Assigned by'), 'Puja Agarwal');
  assert.equal(col('Hold reason'), HOLD);
  // Tracked by the indent no. only: no order / client / PO column; the indent no. first.
  assert.equal(REGISTER_EXCEL_HEAD[0], 'Indent');
  assert.equal(col('Indent'), 'IND-5-1');
  assert.equal(col('Indent type'), 'Primary');
  assert.ok(!REGISTER_EXCEL_HEAD.some((h) => /client|party|order \(|docket/i.test(h)));
  assert.ok(!('poNumber' in r));
});

test('party PO no. out of stock-lot words; supplier PO / other text unchanged', () => {
  assert.equal(withoutPartyPo('Received lot – Aanchal 04-12-2026, indent IND-4-1 (PO PF25Y-00267), Flat 50x6 5930 mm'), 'Received lot – Aanchal 04-12-2026, indent IND-4-1, Flat 50x6 5930 mm');
  assert.equal(withoutPartyPo('Received lot – PO X1, Angle 50x50x6 6000 mm'), 'Received lot – Angle 50x50x6 6000 mm');
  assert.equal(withoutPartyPo('Received lot – Aanchal 04-12-2026, PO X1, Angle 50x50x6 6000 mm'), 'Received lot – Aanchal 04-12-2026, Angle 50x50x6 6000 mm');
  assert.equal(withoutPartyPo('Store row #12 (IND-5-STOCK)'), 'Store row #12 (IND-5-STOCK)');
  assert.equal(withoutPartyPo('Ordered to Aanchal (Rev 7, 01-12-2026)'), 'Ordered to Aanchal (Rev 7, 01-12-2026)');
  assert.equal(withoutPartyPo(null), null);
});

test('"Ordered to" filter key per line', () => {
  assert.equal(orderedToKey(aanchalRule), 'Aanchal');
  assert.equal(orderedToKey({ kind: 'LOCAL_PURCHASE', name: 'Avirup' }), 'Local purchase – Avirup');
  assert.equal(orderedToKey({ kind: 'QUOTE_AWAITED', name: null }), 'Quote awaited');
  assert.equal(orderedToKey({ kind: 'STOCK', name: null }), OT_FROM_STOCK);
  assert.equal(orderedToKey(NOT_ORDERED), 'Not yet ordered');
  assert.equal(orderedToKey({ kind: 'HELD', name: null }), 'Held – below 2 MT');
});
