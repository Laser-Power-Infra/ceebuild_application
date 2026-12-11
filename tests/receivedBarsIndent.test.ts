// Received bars gap (Puja 11-12-2026: "Yes, fix the received bars gap"): bars of a received lot that the lot allocation
// gives to an order (received on another order's indent / by priority / by hand) are netted off its RM indent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  COUNTED_BASIS,
  countedIndentNo,
  countedReason,
  countedStillThere,
  nestReceivedBars,
  pinRows,
  receivedBarRows,
  receivedBarsFor,
  receivedLotWords,
  receivedPiecesByMark,
  receivedWarning,
  type ReceivedLotIn,
} from '../src/lib/rm/receivedBars';
import { allocateLots, checkPinnedKept, withPinned, type AllocDemand, type AllocLot } from '../src/lib/rm/lotAllocate';
import { planIndent, type CutSettings, type PlanPiece, type SectionInfo } from '../src/lib/planning/cutting';
import { buildIndentWorkbook, writeIndentXlsx } from '../src/lib/planning/indentExcel';

const ORDER = 9;
// Flat 50x6 lot of 20 bars × 6000 received on order 4's indent IND-4-1: 12 by indent line, 5 by priority to order 9, 3 free.
const lot = (p: Partial<ReceivedLotIn> = {}): ReceivedLotIn => ({
  lotId: 77,
  sectionKey: 'FL50X6',
  sectionLabel: 'Flat 50x6',
  orderedLengthMm: 6000,
  measuredLengthMm: 6000,
  nos: 20,
  decision: 'ACCEPTED',
  lengthStatus: 'OK',
  indentOrderId: 4,
  shares: [
    { orderId: 4, bars: 12, basis: 'INDENT' },
    { orderId: ORDER, bars: 5, basis: 'PRIORITY' },
    { orderId: null, bars: 3, basis: 'FREE' },
  ],
  jobBars: {},
  vendor: 'Aanchal',
  receiptDate: '2026-12-04',
  indentNo: 'IND-4-1',
  poNumber: 'PF25Y-00267',
  ...p,
});
const barsOf = (orderId: number, l: ReceivedLotIn) => receivedBarsFor(orderId, [l])[0]?.bars ?? 0;

// ------------------------------------------------------------------ which bars are counted

test('PRIORITY share of a lot received on another order\'s indent is counted for the order; the indent order\'s own INDENT rows are not', () => {
  const r = receivedBarsFor(ORDER, [lot()]);
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].bars, r[0].lengthMm, r[0].sectionKey, r[0].usedElsewhere], [5, 6000, 'FL50X6', 0]);
  // Order 4 received it on its own indent line: its INDENT rows ARE its indent – nothing netted.
  assert.deepEqual(receivedBarsFor(4, [lot()]), []);
  // Free bars are nobody's.
  assert.deepEqual(receivedBarsFor(5, [lot()]), []);
});

test('MANUAL and COUNTED shares are counted; a share on a lot of the order\'s own indent never (any basis)', () => {
  const l = lot({ shares: [{ orderId: 4, bars: 10, basis: 'MANUAL' }, { orderId: ORDER, bars: 6, basis: 'MANUAL' }, { orderId: ORDER, bars: 4, basis: COUNTED_BASIS }] });
  assert.equal(barsOf(ORDER, l), 10);
  assert.equal(barsOf(4, l), 0, 'own indent lot – re-allocated by hand or not, it is the indent');
  // A lot with no indent line received on order 4's receipt (INDENT basis = the receipt order) is never netted for order 4.
  assert.equal(barsOf(4, lot({ indentOrderId: null, shares: [{ orderId: 4, bars: 20, basis: 'INDENT' }] })), 0);
});

test('waiting, vendor hold, rejected, deleted and delete-pending lots are never counted; decided short lots are', () => {
  assert.equal(barsOf(ORDER, lot({ decision: 'PENDING' })), 0);
  assert.equal(barsOf(ORDER, lot({ decision: 'VENDOR_HOLD', lengthStatus: 'SHORT' })), 0);
  assert.equal(barsOf(ORDER, lot({ decision: 'REJECTED' })), 0);
  assert.equal(barsOf(ORDER, lot({ decision: 'DELETED' })), 0);
  assert.equal(barsOf(ORDER, lot({ onHold: true })), 0);
  assert.equal(barsOf(ORDER, lot({ decision: 'DEBIT_NOTE', lengthStatus: 'SHORT', measuredLengthMm: 5900 })), 5);
  assert.equal(barsOf(ORDER, lot({ decision: 'ACCEPTED_REPLANNED', lengthStatus: 'SHORT' })), 5);
});

test('bars another order already cut / reserved beyond its own share are not counted (free bars go first); the order\'s own cutting still counts', () => {
  // Order 4 holds 12 by indent but its jobs took 14: 2 over its share = the 3 free bars cover it.
  assert.equal(barsOf(ORDER, lot({ jobBars: { 4: 14 } })), 5);
  // 17 taken: 5 over, 3 free → 2 of this order's 5 bars are gone.
  const r = receivedBarsFor(ORDER, [lot({ jobBars: { 4: 17 } })])[0];
  assert.deepEqual([r.bars, r.usedElsewhere], [3, 2]);
  // This order's own jobs (bars reserved / cut for its pieces) never reduce its count – those pieces are its BOM.
  assert.equal(barsOf(ORDER, lot({ jobBars: { [ORDER]: 5 } })), 5);
});

test('measured length is used (ordered length only when not measured) and the note names the lot in business words', () => {
  const r = receivedBarsFor(ORDER, [lot({ measuredLengthMm: 5930 })])[0];
  assert.equal(r.lengthMm, 5930);
  assert.equal(receivedBarsFor(ORDER, [lot({ measuredLengthMm: 0 })])[0].lengthMm, 6000);
  assert.equal(r.source, 'Received lot – Aanchal 04-12-2026, indent IND-4-1 (PO PF25Y-00267), Flat 50x6 5930 mm');
  assert.ok(!/#\d|lot 77|\b77\b/.test(r.source), 'no internal ids');
  assert.equal(receivedLotWords({ vendor: null, receiptDate: null, indentNo: null, poNumber: 'X1', sectionLabel: 'Angle 50x50x6', lengthMm: 6000 }), 'Received lot – PO X1, Angle 50x50x6 6000 mm');
});

// ------------------------------------------------------------------ nested first, netted off the indent

const NEST = { kerfMm: 3, endAllowanceMm: 10, minOffcutMm: 300 };

test('pieces are nested on the received bars first (measured length decides the pieces per bar) and come off the indent', () => {
  const pieces: PlanPiece[] = [
    { markNo: 'B1', sectionKey: 'FL50X6', lengthMm: 1475, qty: 30 },
    { markNo: 'Z9', sectionKey: 'ISMC100X50', lengthMm: 900, qty: 4 },
  ];
  // 6000 mm: usable 5990 → 4 × 1475 + 3 kerf = 5909 fits; 5 bars → 20 pcs.
  const full = nestReceivedBars(pieces, receivedBarsFor(ORDER, [lot()]), NEST);
  assert.deepEqual(full.uses.map((u) => [u.bars, u.barsUsed, u.pieces]), [[5, 5, [{ markNo: 'B1', lengthMm: 1475, pcs: 20 }]]]);
  assert.deepEqual(full.pieces, [{ markNo: 'B1', sectionKey: 'FL50X6', lengthMm: 1475, qty: 10 }, pieces[1]]);
  // Measured 5900: usable 5890 → only 3 per bar → 15 pcs.
  const short = nestReceivedBars(pieces, receivedBarsFor(ORDER, [lot({ measuredLengthMm: 5900, lengthStatus: 'SHORT', decision: 'DEBIT_NOTE' })]), NEST);
  assert.equal(short.uses[0].pieces[0].pcs, 15);
  assert.equal(short.pieces[0].qty, 15);
  // Nothing given = nothing changes.
  assert.deepEqual(nestReceivedBars(pieces, [], NEST).pieces, pieces);
});

test('bars with no fitting piece are not counted (barsUsed 0) and named in the warning', () => {
  const r = nestReceivedBars([{ markNo: 'L1', sectionKey: 'FL50X6', lengthMm: 6500, qty: 2 }], receivedBarsFor(ORDER, [lot()]), NEST);
  assert.equal(r.uses[0].barsUsed, 0);
  assert.equal(r.pieces[0].qty, 2);
  assert.match(receivedWarning(r.uses)!, /no open piece fits: Received lot – Aanchal 04-12-2026, indent IND-4-1 \(PO PF25Y-00267\), Flat 50x6 6000 mm \(5 bars\) – not counted/);
});

const S: CutSettings = { stdBarMm: 6000, maxCustomMm: 7000, endAllowanceMm: 0, kerfMm: 3, tolPlusMm: 20, bufferPct: 0, minOffcutMm: 300, customMinBars: 5, nestPlusMm: 20, stockMinYieldPct: 60 };
const SEC: Record<string, SectionInfo> = { FL50X6: { label: 'Flat 50x6', kgPerM: 2.355, maxBarMm: 7000 } };

test('Mixed plan: marks that would go on custom-length bars still take the received bars first – the indent buys less', () => {
  const pieces: PlanPiece[] = [{ markNo: 'A1', sectionKey: 'FL50X6', lengthMm: 1200, qty: 100 }];
  const before = planIndent(pieces, SEC, S, 'MIXED');
  const given = receivedBarsFor(ORDER, [lot({ shares: [{ orderId: ORDER, bars: 20, basis: 'PRIORITY' }], nos: 20 })]);
  const n = nestReceivedBars(pieces, given, { kerfMm: S.kerfMm, endAllowanceMm: S.endAllowanceMm, minOffcutMm: S.minOffcutMm });
  // 6000 mm, no end trim: 4 × 1200 + 3 × 3 = 4809 (5 would need 6012) → 20 bars give 80 pcs.
  assert.equal(n.uses[0].barsUsed, 20);
  assert.equal(n.pieces[0].qty, 20);
  const after = planIndent(n.pieces, SEC, S, 'MIXED');
  assert.ok(after.totals.wtKg < before.totals.wtKg, `${after.totals.wtKg} < ${before.totals.wtKg}`);
  assert.equal(after.lines.reduce((a, l) => a + l.bars, 0), 4, '20 pcs left = 4 custom bars of 5');
});

test('warning names the received lot and the pieces; R96 check gets the pieces per mark; Generate window rows', () => {
  const n = nestReceivedBars([{ markNo: 'B1', sectionKey: 'FL50X6', lengthMm: 1475, qty: 30 }], receivedBarsFor(ORDER, [lot()]), NEST);
  assert.equal(
    receivedWarning(n.uses),
    'From stock – received bars given to this order: Received lot – Aanchal 04-12-2026, indent IND-4-1 (PO PF25Y-00267), Flat 50x6 6000 mm: 5 of 5 bars → B1 1475 mm × 20 – netted off this indent (lot allocation).',
  );
  assert.deepEqual(receivedPiecesByMark(n.uses), [{ markNo: 'B1', pcs: 20 }]);
  assert.deepEqual(receivedPiecesByMark(undefined), []);
  assert.deepEqual(receivedBarRows(n.uses), [{ source: n.uses[0].source, section: 'Flat 50x6', lengthMm: 6000, bars: 5, barsUsed: 5, pieces: 20 }]);
  // Not planned (e.g. the BOM cannot be planned yet): the bars given, without counted / pcs.
  assert.deepEqual(receivedBarRows(null, receivedBarsFor(ORDER, [lot()])).map((r) => [r.bars, r.barsUsed, r.pieces]), [[5, null, null]]);
  assert.equal(receivedWarning([]), null);
});

test('Excel OFFCUT USED lists the received lot pieces so Purchase sees why the indent is smaller', () => {
  const SX: CutSettings = { ...S, maxCustomMm: 6000 };
  const n = nestReceivedBars([{ markNo: 'B1', sectionKey: 'FL50X6', lengthMm: 1475, qty: 30 }], receivedBarsFor(ORDER, [lot()]), NEST);
  const plan = planIndent(n.pieces, SEC, SX, 'STANDARD');
  const book = buildIndentWorkbook({ orderLine: 'Order: test', revisionLine: 'REV 1', plan: { ...plan, received: n.uses }, settings: SX, sections: SEC, bom: [{ markNo: 'B1', sectionKey: 'FL50X6', lengthMm: 1475, qty: 30, description: null }] });
  const rows = XLSX.utils.sheet_to_json<unknown[]>(XLSX.read(writeIndentXlsx(book, 'buffer')).Sheets['OFFCUT USED'], { header: 1, defval: null });
  assert.ok(rows.some((r) => String(r[0]).startsWith('RECEIVED LOT')));
  const line = rows.find((r) => r[1] === 'B1 1475 mm')!;
  assert.deepEqual(line.slice(0, 4), ['FL50X6', 'B1 1475 mm', 'Received lot – Aanchal 04-12-2026, indent IND-4-1 (PO PF25Y-00267), Flat 50x6 6000 mm – 5 of 5 bars', 20]);
  assert.ok(!rows.some((r) => String(r[0]).startsWith('No store offcuts')));
});

// ------------------------------------------------------------------ no moving afterwards (pinned on issue)

test('issue check: the draft\'s counted bars must still be the order\'s, else generate again', () => {
  const used = [{ lotId: 77, barsUsed: 5, source: 'Received lot – Aanchal 04-12-2026, Flat 50x6 6000 mm' }];
  assert.deepEqual(countedStillThere(used, new Map([[77, 5]])), []);
  assert.deepEqual(countedStillThere(used, new Map([[77, 3]])), ['Received lot – Aanchal 04-12-2026, Flat 50x6 6000 mm: the draft counted 5 bars, the order now has 3']);
  assert.equal(countedStillThere(used, new Map()).length, 1);
  assert.deepEqual(countedStillThere([{ ...used[0], barsUsed: 0 }], new Map()), []);
});

test('pin on issue: one COUNTED row for the counted bars, the rest keeps its basis; reason names the indent', () => {
  assert.deepEqual(pinRows([{ basis: 'PRIORITY', bars: 8 }], 5), { counted: 5, rest: { basis: 'PRIORITY', bars: 3 } });
  assert.deepEqual(pinRows([{ basis: 'MANUAL', bars: 5 }], 5), { counted: 5, rest: null });
  assert.deepEqual(pinRows([{ basis: COUNTED_BASIS, bars: 4 }, { basis: 'MANUAL', bars: 4 }], 6), { counted: 6, rest: { basis: 'MANUAL', bars: 2 } });
  assert.equal(pinRows([{ basis: 'PRIORITY', bars: 3 }], 5).counted, 3, 'never more than the order has');
  const reason = countedReason('IND-9-2', 5);
  assert.equal(reason, 'Counted on indent IND-9-2 – 5 bars netted off');
  assert.equal(countedIndentNo(reason), 'IND-9-2');
  assert.equal(countedIndentNo('Counted on indent IND-12-10 – 1 bar netted off'), 'IND-12-10');
  assert.equal(countedIndentNo('re-allocated by hand'), null);
});

const alot = (p: Partial<AllocLot>): AllocLot => ({ lotId: 77, sectionKey: 'FL50X6', lengthMm: 6000, bars: 20, kgPerBar: 14.13, indentLineId: 11, indentOrderId: 4, receiptOrderId: 4, ...p });
const dem = (p: Partial<AllocDemand>): AllocDemand => ({ orderId: 5, sectionKey: 'FL50X6', openKg: 0, minPieceMm: 1000, rank: 2, due: null, ...p });

test('automatic re-allocation keeps bars counted on an issued indent with their order (off the lot and off its demand)', () => {
  // Order 9's issued indent counted 5 bars of the lot; a new High-priority order 5 needs 300 kg (22 bars).
  const pinned = [{ lotId: 77, orderId: ORDER, bars: 5 }];
  const adj = withPinned([alot({})], [dem({ orderId: 5, openKg: 300, rank: 1 }), dem({ orderId: ORDER, openKg: 100, rank: 3 })], pinned);
  assert.equal(adj.lots[0].bars, 15);
  assert.equal(Math.round(adj.demand.find((d) => d.orderId === ORDER)!.openKg * 100) / 100, 29.35, '100 − 5 × 14.13');
  const out = allocateLots(adj.lots, adj.demand, { lineOpenBars: { 11: 12 }, knownOrders: new Set([4, 5, ORDER]) });
  assert.equal(out.reduce((a, s) => a + s.bars, 0), 15, 'only the unpinned bars are re-allocated');
  assert.equal(out.find((s) => s.orderId === 4)?.bars, 12);
  assert.equal(out.find((s) => s.orderId === 5)?.bars, 3, 'the High order takes the rest – never the 5 counted bars');
  assert.equal(out.find((s) => s.orderId === ORDER), undefined);
  // Nothing pinned = unchanged inputs.
  const same = withPinned([alot({})], [dem({})], []);
  assert.equal(same.lots[0].bars, 20);
});

test('re-allocation by hand must leave the order its counted bars', () => {
  const pins = [{ lotId: 77, orderId: ORDER, bars: 5, what: 'indent IND-9-2 (PO 112)' }];
  assert.equal(checkPinnedKept([{ orderId: ORDER, bars: 5 }, { orderId: null, bars: 15 }], pins), null);
  assert.equal(checkPinnedKept([{ orderId: ORDER, bars: 7 }, { orderId: 4, bars: 13 }], pins), null);
  assert.equal(
    checkPinnedKept([{ orderId: ORDER, bars: 2 }, { orderId: 4, bars: 18 }], pins),
    '5 bars of this lot are counted on indent IND-9-2 (PO 112) – keep at least 5 for that order (cancel that indent first to free them).',
  );
});
