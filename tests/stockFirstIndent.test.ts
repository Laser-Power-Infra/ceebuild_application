import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  ALL_FROM_STOCK,
  STOCK_FIRST_REMARK,
  fromStockText,
  kindWord,
  lotsLessTaken,
  pendingStockBlock,
  pickOrderAllocations,
  sentToPujaText,
  sourceWords,
  stockFirstRows,
  stockFirstStep,
  stockFirstSummary,
  storeBarRows,
  storeBarsTaken,
  type MatchedAlloc,
} from '@/lib/rm/stockFirst';
import { matchOpenStock, netFromStock, type StockSource, type UncoveredNeed } from '@/lib/satya/openStock';
import { planIndent, type CutSettings } from '@/lib/planning/cutting';
import { buildIndentWorkbook, writeIndentXlsx } from '@/lib/planning/indentExcel';

// Stock first at indent creation (Puja 11-12-2026): "first assign the offcuts and stock unassigned and then generate the indent".

const need = (o: Partial<UncoveredNeed> & Pick<UncoveredNeed, 'orderId' | 'markNo' | 'cutLengthMm' | 'openPcs'>): UncoveredNeed => ({
  poNumber: `PO-${o.orderId}`,
  bomPieceId: o.orderId * 100 + o.cutLengthMm,
  sectionKey: 'ISMC100X50',
  grade: null,
  unitWtKg: 9.56 * (o.cutLengthMm / 1000),
  partCode: null,
  priorityRank: 2,
  due: null,
  ...o,
});
const src = (o: Partial<StockSource> & Pick<StockSource, 'kind' | 'id' | 'lengthMm' | 'nos'>): StockSource => ({ sectionKey: 'ISMC100X50', grade: null, ...o });
const SET = { allowanceMm: 5, sameGrade: true };

const alloc = (o: Partial<MatchedAlloc>): MatchedAlloc => ({
  orderId: 7,
  bomPieceId: 1,
  markNo: 'A1',
  cutLengthMm: 1200,
  sourceKind: 'FREE_BAR',
  sourceId: 12,
  sourceLengthMm: 6000,
  sectionKey: 'ISMC100X50',
  bars: 1,
  pcs: 4,
  kg: 4 * 9.56 * 1.2,
  leftoverMm: 6000 - 4 * 1205,
  ...o,
});

// ------------------------------------------------------------------ the global match, this order's share

test('global match: a High-priority order is served first – the indented order gets only what is left', () => {
  const sources = [src({ kind: 'FREE_BAR', id: 12, lengthMm: 6000, nos: 1 }), src({ kind: 'OFFCUT', id: 13, lengthMm: 2500, nos: 1 })];
  const mineOf = (needs: UncoveredNeed[]) => pickOrderAllocations(matchOpenStock(sources, needs, SET), 7).mine.map((a) => [a.sourceKind, a.sourceId, a.pcs]);
  const ours = need({ orderId: 7, markNo: 'A1', cutLengthMm: 1200, openPcs: 6, priorityRank: 2, due: '2026-12-20' });
  // Alone, order 7 would take the offcut first (least leftover: 2 pcs, 90 mm left) and then the 6 m bar (4 pcs).
  assert.deepEqual(mineOf([ours]), [
    ['OFFCUT', 13, 2],
    ['FREE_BAR', 12, 4],
  ]);
  // A High-priority order needing the same section is served first (6 m bar = 4 × 1450): order 7 keeps only the offcut.
  const high = need({ orderId: 9, markNo: 'B1', cutLengthMm: 1450, openPcs: 4, priorityRank: 1, due: '2026-12-30' });
  assert.deepEqual(mineOf([ours, high]), [['OFFCUT', 13, 2]]);
});

test('pickOrderAllocations: other orders left out; the stock Puja rejected for this order is not offered again', () => {
  const all = [alloc({}), alloc({ orderId: 8, markNo: 'B1' }), alloc({ sourceKind: 'CUT_PIECE', sourceId: 45, markNo: 'A-2', bars: 2, pcs: 2 }), alloc({ sourceId: 14, markNo: 'A3' })];
  const r = pickOrderAllocations(all, 7, [
    { sourceKind: 'CUT_PIECE', sourceId: 45, markNo: 'a2' }, // same mark, other spelling
    { sourceKind: 'FREE_BAR', sourceId: 14, markNo: 'A9' }, // same row, another mark: still offered
  ]);
  assert.deepEqual(
    r.mine.map((a) => `${a.sourceId}/${a.markNo}`),
    ['12/A1', '14/A3'],
  );
  assert.deepEqual(
    r.dropped.map((a) => `${a.sourceId}/${a.markNo}`),
    ['45/A-2'],
  );
});

// ------------------------------------------------------------------ what the click does

test('stockFirstStep: pending blocks everyone; nothing matched = generate as today; stock matched = draft nets it, allocated on issue (rule 237, Admin or not)', () => {
  assert.equal(stockFirstStep({ pending: 2, matched: 3, isAdmin: true }), 'BLOCKED');
  assert.equal(stockFirstStep({ pending: 1, matched: 0, isAdmin: false }), 'BLOCKED');
  assert.equal(stockFirstStep({ pending: 0, matched: 0, isAdmin: true }), 'GENERATE');
  assert.equal(stockFirstStep({ pending: 0, matched: 0, isAdmin: false }), 'GENERATE');
  // Drafts are never offered stock: nothing is assigned or sent to Puja at Generate – the same step for everyone.
  assert.equal(stockFirstStep({ pending: 0, matched: 2, isAdmin: true }), 'GENERATE_STOCK_ON_ISSUE');
  assert.equal(stockFirstStep({ pending: 0, matched: 2, isAdmin: false }), 'GENERATE_STOCK_ON_ISSUE');
});

test('pendingStockBlock: Puja decides first – Admin is sent to Approvals, others wait for her', () => {
  assert.equal(pendingStockBlock([], true), null);
  assert.equal(pendingStockBlock([], false), null);
  const p = [
    { requestId: 31, markNo: 'A1', pcs: 4 },
    { requestId: 31, markNo: 'a1', pcs: 2 },
    { requestId: 31, markNo: 'B2', pcs: 1 },
  ];
  assert.equal(pendingStockBlock(p, false), 'Stock for this order is waiting for Puja (request #31: 7 pcs of 2 marks from stock). Generate the indent after she decides.');
  const admin = pendingStockBlock(p, true)!;
  assert.match(admin, /waiting on Approvals \(request #31: 7 pcs of 2 marks from stock\)/);
  assert.match(admin, /Approve or reject it there first, then generate the indent\./);
  assert.match(pendingStockBlock([{ requestId: null, markNo: 'A1', pcs: 1 }], false)!, /\(a request: 1 pc of 1 mark from stock\)/);
});

test('sent-to-Puja message and the approval remark', () => {
  assert.equal(sentToPujaText(12, 3), 'Sent to Puja: 12 pcs of 3 marks from stock. Generate the indent after she decides.');
  assert.equal(sentToPujaText(1, 1), 'Sent to Puja: 1 pc of 1 mark from stock. Generate the indent after she decides.');
  assert.equal(STOCK_FIRST_REMARK, 'Stock first at indent creation (Puja 11-12-2026)');
  assert.match(ALL_FROM_STOCK, /^Every piece is covered from stock/);
});

// ------------------------------------------------------------------ preview rows (business words, scrap)

test('preview rows: store row / offcut / cut piece in business words, leftover and scrap kg / %', () => {
  const rows = stockFirstRows([
    alloc({ sourceLabel: 'Store #12 ISMC 100x50 6000 mm @ Bay 2' }),
    alloc({ sourceKind: 'OFFCUT', sourceId: 13, sourceLengthMm: 2500, bars: 1, pcs: 2, kg: 2 * 9.56 * 1.2, leftoverMm: 2500 - 2 * 1205, sourceLabel: 'Store #13 ISMC 100x50 2500 mm (offcut)' }),
    alloc({ sourceKind: 'CUT_PIECE', sourceId: 45, sourceLengthMm: 1300, bars: 3, pcs: 3, kg: 3 * 9.56 * 1.2, leftoverMm: 100, sourceLabel: 'Cut piece #45 ISMC 100x50 1300 mm SC-1' }),
    alloc({ sourceKind: 'CUT_PIECE', sourceId: 46, sourceLengthMm: 1200, bars: 2, pcs: 2, kg: 2 * 9.56 * 1.2, leftoverMm: 0, sourceLabel: 'Finished part #46 ISMC 100x50 1200 mm A1' }),
  ]);
  assert.deepEqual(
    rows.map((r) => [r.kind, r.source, r.bars]),
    [
      ['Store bar', 'Store row #12 ISMC 100x50 6000 mm @ Bay 2', 1],
      ['Offcut', 'Store row #13 ISMC 100x50 2500 mm (offcut)', 1],
      ['Cut piece', 'Cut piece ISMC 100x50 1300 mm SC-1', null],
      ['Finished part', 'Finished part ISMC 100x50 1200 mm A1', null],
    ],
  );
  // 6 m bar, 4 × (1200 + 5): 1180 mm left = 11.28 kg, 19.7 %.
  assert.equal(rows[0].leftoverMm, 1180);
  assert.equal(rows[0].scrapKg, 11.281);
  assert.equal(rows[0].scrapPct, 19.7);
  // Cut pieces re-cut: 100 mm off each of 3 pieces.
  assert.equal(rows[2].leftoverMm, 300);
  assert.equal(rows[2].scrapPct, 7.7);
  assert.equal(rows[3].leftoverMm, 0);
  assert.deepEqual(stockFirstSummary([alloc({}), alloc({ markNo: 'a1', pcs: 2, kg: 10 }), alloc({ markNo: 'B1', pcs: 1, kg: null })]), { pcs: 7, marks: 2, kg: 56 });
});

test('sourceWords without a label (allocations read back from the register)', () => {
  assert.equal(sourceWords('FREE_BAR', null, { sectionKey: 'L50X50X6', lengthMm: 6000, sourceId: 21 }), 'Store row #21 L50X50X6 6000 mm');
  assert.equal(sourceWords('OFFCUT', null, { sectionKey: 'L50X50X6', lengthMm: 900, sourceId: 22 }), 'Store row #22 L50X50X6 900 mm (offcut)');
  assert.equal(sourceWords('CUT_PIECE', null, { sectionKey: 'L50X50X6', lengthMm: 450, sourceId: 23 }), 'Cut piece L50X50X6 450 mm');
  assert.equal(kindWord('CUT_PIECE'), 'Cut piece');
  assert.equal(kindWord('FREE_BAR'), 'Store bar');
});

// ------------------------------------------------------------------ the indent after the stock

test('store bars a proposed allocation takes come off the planner lots of the same store row', () => {
  const taken = storeBarsTaken([alloc({ sourceId: 12, bars: 2 }), alloc({ sourceId: 12, bars: 1, markNo: 'A2' }), alloc({ sourceKind: 'CUT_PIECE', sourceId: 12, bars: 5 }), alloc({ sourceKind: 'OFFCUT', sourceId: 13, bars: 1 })]);
  assert.deepEqual([...taken], [[12, 3], [13, 1]]);
  const lots = [
    { sectionKey: 'X', lengthMm: 6000, nos: 5, note: 'store#12 Bay 2 (full bars)' },
    { sectionKey: 'X', lengthMm: 2500, nos: 1, note: 'store#13 (offcuts)' },
    { sectionKey: 'X', lengthMm: 3000, nos: 4, note: 'store#14 (offcuts)' },
  ];
  assert.deepEqual(
    lotsLessTaken(lots, taken).map((l) => [l.note, l.nos]),
    [
      ['store#12 Bay 2 (full bars)', 2],
      ['store#14 (offcuts)', 4],
    ],
  );
  assert.equal(lots[0].nos, 5, 'the lots themselves are not changed');
  assert.equal(lotsLessTaken(lots, new Map()), lots);
  // Never below 0 when the match took more than the planner sees.
  assert.deepEqual(lotsLessTaken([{ nos: 1, note: 'store#12' }], new Map([[12, 3]])), []);
});

test('approved + proposed allocations are netted off the indent pieces together (mark + cut length)', () => {
  const pieces = [
    { markNo: 'A1', sectionKey: 'X', lengthMm: 1200, qty: 10 },
    { markNo: 'B1', sectionKey: 'X', lengthMm: 800, qty: 3 },
  ];
  const r = netFromStock(pieces, [
    { markNo: 'A1', lengthMm: 1200, pcs: 4 },
    { markNo: 'a1', lengthMm: 1200, pcs: 2 },
    { markNo: 'B1', lengthMm: 800, pcs: 5 },
  ]);
  assert.deepEqual(r.pieces, [{ markNo: 'A1', sectionKey: 'X', lengthMm: 1200, qty: 4 }]);
  assert.deepEqual(r.netted, [
    { markNo: 'A1', lengthMm: 1200, pcs: 6 },
    { markNo: 'B1', lengthMm: 800, pcs: 3 },
  ]);
  assert.equal(fromStockText([{ markNo: 'A1', lengthMm: 1200, pcs: 6, source: 'Store row #12 ISMC100X50 6000 mm' }, { markNo: 'B1', lengthMm: 800, pcs: 3 }]), 'A1 1200 mm × 6 (Store row #12 ISMC100X50 6000 mm), B1 800 mm × 3');
});

test('store bars the planner still uses, in business words', () => {
  assert.deepEqual(
    storeBarRows([
      { sectionKey: 'X', sectionLabel: 'ISMC 100x50', lengthMm: 6000, note: 'store#12 Bay 2 (full bars) (assigned)', assigned: true, pieces: 5, barsUsed: 1 },
      { sectionKey: 'X', sectionLabel: null, lengthMm: 2500, note: 'store#13 (offcuts)', pieces: 2, barsUsed: 1 },
      { sectionKey: 'X', lengthMm: 900, note: 'store#14 (offcuts)', pieces: 0, barsUsed: 0 },
    ]),
    [
      { source: 'Store row #12 ISMC 100x50 6000 mm', section: 'ISMC 100x50', lengthMm: 6000, bars: 1, pieces: 5, assigned: true },
      { source: 'Store row #13 X 2500 mm (offcut)', section: 'X', lengthMm: 2500, bars: 1, pieces: 2, assigned: false },
    ],
  );
});

// ------------------------------------------------------------------ Excel OFFCUT USED keeps showing what came from stock

const S: CutSettings = { stdBarMm: 6000, maxCustomMm: 6000, endAllowanceMm: 0, kerfMm: 0, tolPlusMm: 20, bufferPct: 0, minOffcutMm: 300, customMinBars: 5 };
const SEC = { X: { label: 'ISMC 100x50', kgPerM: 9.56, maxBarMm: null } };
const offcutSheet = (fromStock?: { markNo: string; lengthMm: number; pcs: number; sectionKey: string | null; source: string | null }[], withStore = false) => {
  const plan = planIndent([{ markNo: 'A1', sectionKey: 'X', lengthMm: 1200, qty: 4 }], SEC, S, 'STANDARD', withStore ? [{ sectionKey: 'X', lengthMm: 2500, nos: 1, note: 'store#13 (offcuts)' }] : []);
  const book = buildIndentWorkbook({ orderLine: 'Order: test', revisionLine: 'REV 1', plan: { ...plan, fromStock }, settings: S, sections: SEC, bom: [{ markNo: 'A1', sectionKey: 'X', lengthMm: 1200, qty: 10, description: null }] });
  const wb = XLSX.read(writeIndentXlsx(book, 'buffer'));
  return XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['OFFCUT USED'], { header: 1, defval: null });
};

test('Excel OFFCUT USED: pieces netted from approved stock allocations are listed with their source', () => {
  const rows = offcutSheet([{ markNo: 'A1', lengthMm: 1200, pcs: 6, sectionKey: 'ISMC100X50', source: 'Store row #12 ISMC100X50 6000 mm' }]);
  assert.ok(rows.some((r) => String(r[0]).startsWith('FROM STOCK (approved allocation')));
  const line = rows.find((r) => r[1] === 'A1 1200 mm')!;
  assert.deepEqual(line.slice(0, 4), ['ISMC100X50', 'A1 1200 mm', 'Store row #12 ISMC100X50 6000 mm', 6]);
  assert.ok(!rows.some((r) => String(r[0]).startsWith('No store offcuts')));
  // Store bars used by the planner and stock allocations both show.
  const both = offcutSheet([{ markNo: 'A1', lengthMm: 1200, pcs: 6, sectionKey: 'ISMC100X50', source: null }], true);
  assert.ok(both.some((r) => String(r[2] ?? '').includes('store#13')));
  assert.ok(both.some((r) => r[1] === 'A1 1200 mm' && r[2] === 'approved stock allocation'));
  // Nothing from stock: the old line stays.
  assert.ok(offcutSheet().some((r) => r[0] === 'No store offcuts or stock deducted in this indent.'));
});
