import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayRangeText, filterStockList, hasStockListFilter, parseStockListQuery, stockListFilterText, stockListOptions } from '../src/lib/factory/stockListFilter';
import { dateAfter, dateDay, fifoChunks, istDay, markEntryChunks, markGroupDates, remnantBookingDay, remnantJobNo, storeParentId, storeRowDates, uncutLotsSince } from '../src/lib/factory/stockDates';

const rows = [
  { group: 'READY', section: 'Flat 50x6', lengthMm: 1445, poNumber: null, markNo: 'STP-SC-1', partCode: null, note: 'GALV-SrNo-346', remark: null },
  { group: 'UNCUT_ASSIGNED', section: 'Flat 50x6', lengthMm: 6000, poNumber: 'N926Y-00023', markNo: 'FH-1', partCode: null, note: null, remark: null },
  { group: 'CUT_NOT_ASSIGNED', section: 'Angle 75x75x6', lengthMm: 2324, poNumber: null, markNo: '108A3', partCode: null, note: null, remark: 'drawing check – 16 mm short' },
  { group: 'UNCUT_FREE', section: 'Flat 40x5', lengthMm: null, poNumber: null, markNo: null, partCode: null, note: null, remark: null },
];

test('query from the URL: blanks and bad numbers ignored', () => {
  const q = parseStockListQuery({ sec: 'Flat 50x6', lmin: '1000', lmax: 'abc', q: '  ' });
  assert.deepEqual(q, { sec: 'Flat 50x6', lmin: 1000, lmax: null, grp: null, ord: null, q: null, av: false, sf: null, st: null, pf: null, pt: null });
  assert.ok(parseStockListQuery({ av: '1' }).av);
  assert.ok(hasStockListFilter(q));
  assert.ok(!hasStockListFilter(parseStockListQuery({})));
});

test('filters: section, length range, group, order / free, words', () => {
  const f = (sp: Record<string, string>) => filterStockList(rows, parseStockListQuery(sp)).map((r) => r.markNo);
  assert.deepEqual(f({ sec: 'Flat 50x6' }), ['STP-SC-1', 'FH-1']);
  assert.deepEqual(f({ lmin: '1000', lmax: '3000' }), ['STP-SC-1', '108A3']);
  assert.deepEqual(f({ grp: 'READY' }), ['STP-SC-1']);
  assert.deepEqual(f({ ord: 'N926Y-00023' }), ['FH-1']);
  assert.deepEqual(f({ ord: 'FREE' }), ['STP-SC-1', '108A3', null]);
  assert.deepEqual(f({ ord: 'HOLD' }), ['STP-SC-1', 'FH-1', '108A3', null], 'old link: no such filter');
  assert.deepEqual(f({ q: 'galv 346' }), ['STP-SC-1']);
  // "Available only" = no order and nothing to settle; combines with the others.
  assert.deepEqual(f({ av: '1' }), ['STP-SC-1', null]);
  assert.deepEqual(f({ av: '1', sec: 'Flat 50x6' }), ['STP-SC-1']);
  // A length filter leaves out rows without a length (they cannot be placed in the range).
  assert.deepEqual(f({ lmin: '0' }).includes(null), false);
});

test('options and the filter line', () => {
  const o = stockListOptions(rows);
  assert.deepEqual(o.sections.map((s) => s[0]), ['Angle 75x75x6', 'Flat 40x5', 'Flat 50x6']);
  assert.equal(o.free, 3);
  assert.equal(o.groups[0][1], 'Uncut free');
  assert.equal(stockListFilterText(parseStockListQuery({ sec: 'Flat 50x6', lmin: '1000', ord: 'FREE', q: 'FH' })), 'Flat 50x6 · 1000–… mm · free · "FH"');
});

test('order filter by works order no. (rule 241): WO-26 picks the order, choices are WO nos., the PO is never echoed', () => {
  const wo = [
    { group: 'UNCUT_ASSIGNED', section: 'Flat 50x6', lengthMm: 6000, orderId: 26, poNumber: 'N926Y-00023', markNo: 'FH-1', partCode: null, note: null, remark: null },
    { group: 'CUT_ASSIGNED', section: 'Flat 50x6', lengthMm: 1445, orderId: 9, poNumber: 'OZ26826-003', markNo: 'G-1', partCode: null, note: null, remark: null },
    { group: 'UNCUT_FREE', section: 'Flat 40x5', lengthMm: 6000, orderId: null, poNumber: null, markNo: null, partCode: null, note: null, remark: null },
  ];
  const f = (sp: Record<string, string>) => filterStockList(wo, parseStockListQuery(sp)).map((r) => r.markNo);
  assert.deepEqual(f({ ord: 'WO-26' }), ['FH-1']);
  assert.deepEqual(f({ ord: 'N926Y-00023' }), ['FH-1']); // old link
  assert.deepEqual(f({ q: 'wo-9' }), ['G-1']);
  assert.deepEqual(stockListOptions(wo).orders, [['WO-9', 1], ['WO-26', 1]]);
  assert.equal(stockListFilterText(parseStockListQuery({ ord: 'WO-26' })), 'WO-26');
  assert.equal(stockListFilterText(parseStockListQuery({ ord: 'N926Y-00023' })), 'one order');
});

// ---- Date filters (Puja 11-12-2026): in stock since (sf / st) and production entry (pf / pt).
const dated = [
  { group: 'CUT_ASSIGNED', section: 'Flat 50x6', lengthMm: 1445, poNumber: 'N926Y-00023', markNo: 'FH-1', partCode: null, note: null, inStockSince: '2026-11-03', lastEntryDate: '2026-11-20' },
  { group: 'READY', section: 'Flat 50x6', lengthMm: 1445, poNumber: 'N926Y-00023', markNo: 'FH-2', partCode: null, note: null, inStockSince: '2026-10-15', lastEntryDate: '2026-10-18' },
  { group: 'UNCUT_FREE', section: 'Flat 40x5', lengthMm: 6000, poNumber: null, markNo: null, partCode: null, note: null, inStockSince: '2026-11-25', lastEntryDate: null },
  { group: 'UNCUT_ASSIGNED', section: 'All sections (RM lots)', lengthMm: null, poNumber: 'OZ26D08-001', markNo: 'LOTS', partCode: null, note: null, inStockSince: null, lastEntryDate: null },
];

test('date query: date input and dd-mm-yyyy, bad dates ignored, reversed range turned round', () => {
  const q = parseStockListQuery({ sf: '2026-11-01', st: '30-11-2026', pf: '2026-02-31', pt: 'x' });
  assert.equal(q.sf, '2026-11-01');
  assert.equal(q.st, '2026-11-30');
  assert.equal(q.pf, null);
  assert.equal(q.pt, null);
  assert.ok(hasStockListFilter(q));
  assert.ok(hasStockListFilter(parseStockListQuery({ pt: '2026-12-01' })));
  const r = parseStockListQuery({ sf: '2026-12-10', st: '2026-12-01' });
  assert.deepEqual([r.sf, r.st], ['2026-12-01', '2026-12-10']);
});

test('date filters: both days included, a row without the date is left out while the filter is set', () => {
  const f = (sp: Record<string, string>) => filterStockList(dated, parseStockListQuery(sp)).map((r) => r.markNo);
  assert.deepEqual(f({}), ['FH-1', 'FH-2', null, 'LOTS']);
  assert.deepEqual(f({ sf: '2026-11-01' }), ['FH-1', null]);
  assert.deepEqual(f({ st: '2026-11-03' }), ['FH-1', 'FH-2']);
  assert.deepEqual(f({ sf: '2026-11-03', st: '2026-11-03' }), ['FH-1']);
  // Production entry: bars / lots have none – out while pf / pt is set.
  assert.deepEqual(f({ pf: '2026-10-01' }), ['FH-1', 'FH-2']);
  assert.deepEqual(f({ pf: '2026-11-01', pt: '2026-11-30' }), ['FH-1']);
  // Combines with the other filters.
  assert.deepEqual(f({ sf: '2026-10-01', grp: 'READY' }), ['FH-2']);
  assert.deepEqual(f({ sf: '2026-10-01', av: '1' }), [null]);
});

test('date options and the filter line', () => {
  const o = stockListOptions(dated);
  assert.deepEqual(o.since, { n: 3, min: '2026-10-15', max: '2026-11-25' });
  assert.deepEqual(o.entry, { n: 2, min: '2026-10-18', max: '2026-11-20' });
  assert.equal(stockListFilterText(parseStockListQuery({ sf: '2026-11-01' })), 'in stock since ≥ 01-11-2026');
  assert.equal(stockListFilterText(parseStockListQuery({ st: '2026-11-30', pf: '2026-11-05', pt: '2026-11-05' })), 'in stock since ≤ 30-11-2026 · production entry 05-11-2026');
  assert.equal(stockListFilterText(parseStockListQuery({ sec: 'Flat 50x6', pf: '2026-11-01', pt: '2026-11-30' })), 'Flat 50x6 · production entry 01-11-2026–30-11-2026');
  assert.equal(dayRangeText(null, null), null);
});

// ---- The dates themselves (src/lib/factory/stockDates.ts).
test('FIFO chunks: one per day, a correction takes back the latest pieces', () => {
  assert.deepEqual(fifoChunks([{ date: '2026-11-05', qty: 4 }, { date: '2026-11-01', qty: 10 }, { date: '2026-11-05', qty: 2 }]), [{ date: '2026-11-01', qty: 10 }, { date: '2026-11-05', qty: 6 }]);
  assert.deepEqual(fifoChunks([{ date: '2026-11-01', qty: 10 }, { date: '2026-11-05', qty: 6 }, { date: '2026-11-07', qty: -8 }]), [{ date: '2026-11-01', qty: 8 }]);
  const c = [{ date: '2026-11-01', qty: 10 }, { date: '2026-11-05', qty: 6 }];
  assert.equal(dateAfter(c, 0), '2026-11-01');
  assert.equal(dateAfter(c, 9), '2026-11-01');
  assert.equal(dateAfter(c, 10), '2026-11-05');
  assert.equal(dateAfter(c, 16), null);
});

test('mark rows: ready = earliest cut (dispatched first), then for modification, cut assigned = latest cut', () => {
  // 10 cut on 01-11, 6 cut on 05-11; 8 numbered on 03-11, 4 on 08-11 (12 numbered).
  const m = markEntryChunks([
    { op: 'CROPPING', date: '2026-11-01', pcs: 10 },
    { op: 'SHEARING', date: '2026-11-05', pcs: 6 },
    { op: 'NUMBERING', date: '2026-11-03', pcs: 8 },
    { op: 'NUMBERING', date: '2026-11-08', pcs: 4 },
  ]);
  // 9 ready (3 of them dispatched), 2 for modification, 5 cut assigned.
  const d = markGroupDates(m, { ready: 9, forModification: 2, cutAssigned: 5 }, 6);
  // Ready in stock = pieces 4..9: cut 01-11; numbered by 03-11 (pieces 1–8) and 08-11 (piece 9).
  assert.deepEqual(d.READY, { inStockSince: '2026-11-01', lastEntryDate: '2026-11-08' });
  // Pieces 10..11: piece 10 cut 01-11, 11 cut 05-11, numbered 08-11.
  assert.deepEqual(d.FOR_MODIFICATION, { inStockSince: '2026-11-01', lastEntryDate: '2026-11-08' });
  // Pieces 12..16: cut 05-11; numbering reached piece 12 on 08-11.
  assert.deepEqual(d.CUT_ASSIGNED, { inStockSince: '2026-11-05', lastEntryDate: '2026-11-08' });
  // Only cutting: production entry = the latest cutting date of the pieces in the row.
  const onlyCut = markGroupDates(markEntryChunks([{ op: 'CROPPING', date: '2026-11-01', pcs: 10 }, { op: 'CROPPING', date: '2026-11-05', pcs: 6 }]), { ready: 0, forModification: 0, cutAssigned: 16 }, 0);
  assert.deepEqual(onlyCut.CUT_ASSIGNED, { inStockSince: '2026-11-01', lastEntryDate: '2026-11-05' });
  assert.deepEqual(onlyCut.READY, { inStockSince: null, lastEntryDate: null });
  // No production entry on record: never a date.
  assert.deepEqual(markGroupDates(markEntryChunks([]), { ready: 0, forModification: 0, cutAssigned: 4 }, 0).CUT_ASSIGNED, { inStockSince: null, lastEntryDate: null });
});

test('uncut RM lots: receipt date of the earliest lot not yet cut', () => {
  const lots = [{ date: '2026-11-10', qty: 2000 }, { date: '2026-11-01', qty: 1000 }];
  assert.equal(uncutLotsSince(lots, 0), '2026-11-01');
  assert.equal(uncutLotsSince(lots, 999), '2026-11-01');
  assert.equal(uncutLotsSince(lots, 1000), '2026-11-10');
  assert.equal(uncutLotsSince(lots, 3000), null);
  assert.equal(uncutLotsSince([], 0), null);
});

test('store rows: split row follows the row it came from, excess / remnant = production date, else the day entered', () => {
  assert.equal(storeParentId('Assigned from stock row #23'), 23);
  assert.equal(storeParentId('From stock allocation #7 (store #41) for FH-1: grade E250'), 41);
  assert.equal(storeParentId('Remnant of job J-12'), null);
  assert.equal(remnantJobNo('Remnant of job J-12'), 'J-12');
  assert.equal(remnantJobNo('Remnant of OLDSTOCK (sheet line 4)'), null);
  const rows = new Map([
    [23, { created: '2026-10-01', parentId: null, madeOn: null }],
    [70, { created: '2026-12-09', parentId: 23, madeOn: null }],
    [80, { created: '2026-12-10', parentId: 81, madeOn: null }],
    [81, { created: '2026-11-21', parentId: null, madeOn: '2026-11-20' }],
    [90, { created: '2026-12-01', parentId: 999, madeOn: null }],
    [91, { created: '2026-12-02', parentId: 92, madeOn: null }],
    [92, { created: '2026-12-01', parentId: 91, madeOn: null }],
  ] as [number, { created: string; parentId: number | null; madeOn: string | null }][]);
  assert.deepEqual(storeRowDates(23, rows), { inStockSince: '2026-10-01', lastEntryDate: null });
  assert.deepEqual(storeRowDates(70, rows), { inStockSince: '2026-10-01', lastEntryDate: null });
  assert.deepEqual(storeRowDates(81, rows), { inStockSince: '2026-11-20', lastEntryDate: '2026-11-20' });
  assert.deepEqual(storeRowDates(80, rows), { inStockSince: '2026-11-20', lastEntryDate: '2026-11-20' });
  // Parent not found: the row's own day; a loop never hangs.
  assert.deepEqual(storeRowDates(90, rows), { inStockSince: '2026-12-01', lastEntryDate: null });
  assert.deepEqual(storeRowDates(91, rows), { inStockSince: '2026-12-01', lastEntryDate: null });
  assert.deepEqual(storeRowDates(5, rows), { inStockSince: null, lastEntryDate: null });
  // Remnant row and its booking are saved together: the closest booking within the window.
  const at = new Date('2026-11-20T10:00:00Z');
  assert.equal(remnantBookingDay(at, [{ createdAt: new Date('2026-11-20T10:00:00.050Z'), entryDate: '2026-11-19' }, { createdAt: new Date('2026-11-25T10:00:00Z'), entryDate: '2026-11-25' }]), '2026-11-19');
  assert.equal(remnantBookingDay(at, [{ createdAt: new Date('2026-11-20T11:00:00Z'), entryDate: '2026-11-20' }]), null);
  // IST day of a row entered late evening UTC = next day in India.
  assert.equal(istDay(new Date('2026-11-30T20:00:00Z')), '2026-12-01');
  assert.equal(dateDay(new Date('2026-11-30T00:00:00Z')), '2026-11-30');
});
