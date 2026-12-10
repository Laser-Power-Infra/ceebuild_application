import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  coverKindOf,
  coverLogText,
  coverNote,
  excessText,
  indentLineAfterTake,
  indentMarkOpen,
  jobCandidates,
  planCardReduction,
  planIndentReduction,
  proposalScrap,
  reducePlanned,
  stripAbsHoldNote,
  takenFromNote,
  whyNotMatched,
  type CardLineIn,
  type CardOpIn,
  type IndentLineIn,
} from '@/lib/production/stockPlanReduce';
import { reducePlanned as absReducePlanned, reduceNote } from '@/lib/factory/absPartsReuse';
import { barsToBuy } from '@/lib/rm/stockToIndents';

const CUT = { kerfMm: 3, endAllowanceMm: 0, nestPlusMm: 0 };
const d = (s: string) => new Date(`${s}T10:00:00Z`);

// ------------------------------------------------------------------ never below cut

test('job lines: never below what is cut, the rest stays on the plan', () => {
  const r = reducePlanned([{ id: 1, ref: 'J-5-1', planned: 10, floor: 8 }], 5);
  assert.deepEqual(r.changes, [{ id: 1, ref: 'J-5-1', oldPlanned: 10, newPlanned: 8, floor: 8 }]);
  assert.equal(r.left, 3, '3 pcs could not be taken off – already cut');
  const none = reducePlanned([{ id: 1, ref: 'J-5-1', planned: 6, floor: 6 }], 4);
  assert.equal(none.changes.length, 0);
  assert.equal(none.left, 4);
  // The galvanised parts job uses the same function (moved to the shared lib).
  assert.equal(absReducePlanned, reducePlanned);
});

test('job lines: several lines – material to come first, then received lots, newest first; line at 0 = covered', () => {
  const lines = [
    { id: 11, jobNo: 'J-5-1', sourceType: 'RECEIPT', planned: 6, cut: 2, createdAt: d('2026-12-01') },
    { id: 12, jobNo: 'J-5-2', sourceType: 'NEW_RM', planned: 4, cut: 0, createdAt: d('2026-12-02') },
    { id: 13, jobNo: 'J-5-3', sourceType: 'STOCK', planned: 5, cut: 0, createdAt: d('2026-12-03') },
    { id: 14, jobNo: 'J-5-4', sourceType: 'NEW_RM', planned: 9, cut: 0, createdAt: d('2026-12-12') },
  ];
  const cand = jobCandidates(lines, 'PIECE', d('2026-12-10'));
  assert.deepEqual(cand.map((c) => c.ref), ['J-5-2', 'J-5-1', 'J-5-3'], 'J-5-4 made after the approval is left alone');
  const r = reducePlanned(cand, 7);
  assert.deepEqual(r.changes.map((c) => [c.ref, c.oldPlanned, c.newPlanned]), [['J-5-2', 4, 0], ['J-5-1', 6, 3]]);
  assert.equal(r.left, 0);
  // Bars / offcuts reserved to the order: only material to come comes down (the reserved bar is still cut).
  assert.deepEqual(jobCandidates(lines, 'BAR', d('2026-12-10')).map((c) => c.ref), ['J-5-2']);
  // Jobs named by Puja first.
  assert.equal(reducePlanned(jobCandidates(lines, 'PIECE', d('2026-12-10'), ['j-5-3']), 2).changes[0].ref, 'J-5-3');
  assert.equal(coverKindOf('CUT_PIECE'), 'PIECE');
  assert.equal(coverKindOf('FREE_BAR'), 'BAR');
  assert.equal(coverKindOf('OFFCUT'), 'BAR');
});

// ------------------------------------------------------------------ cards

test('combined card split across orders: only this order + mark comes down, operations never below what is entered', () => {
  // Card C-7 carries order 5 mark B2 (10 pcs, 3 cut) and order 6 mark X1 (8 pcs, 8 cut) – one bar nest.
  const lines: CardLineIn[] = [{ id: 101, cardId: 7, cardNo: 'C-7', planned: 10, made: 3, ops: ['CROPPING', 'PUNCHING'], unitKg: 2.5 }];
  const ops: CardOpIn[] = [
    { id: 1, cardId: 7, operation: 'CROPPING', sequence: 1, planned: 18, plannedKg: 45, done: 11 },
    { id: 2, cardId: 7, operation: 'PUNCHING', sequence: 2, planned: 18, plannedKg: null, done: 2 },
    { id: 3, cardId: 7, operation: 'MARKING', sequence: 3, planned: 8, plannedKg: null, done: 0 },
  ];
  const r = planCardReduction(lines, ops, 4);
  assert.deepEqual(r.lines, [{ id: 101, cardId: 7, cardNo: 'C-7', oldPlanned: 10, newPlanned: 6, made: 3, closed: false }]);
  assert.deepEqual(
    r.ops.map((o) => [o.operation, o.oldPlanned, o.newPlanned, o.oldKg, o.newKg]),
    [
      ['CROPPING', 18, 14, 45, 35],
      ['PUNCHING', 18, 14, null, null],
    ],
    'MARKING (other order only) untouched',
  );
  assert.deepEqual(r.cards, [{ cardId: 7, cardNo: 'C-7', minus: 4 }]);
  // 15 entered at the card's cropping op (both orders): planned 18 comes down to 15 only, never below what is entered.
  const tight = planCardReduction(lines, [{ ...ops[0], done: 15 }], 4);
  assert.equal(tight.lines[0].newPlanned, 6);
  assert.equal(tight.ops[0].newPlanned, 15, 'card operation kept at what is entered');
  assert.equal(tight.left, 0);
});

test('cards: several lines of the mark, never below made, a line at 0 is closed', () => {
  const lines: CardLineIn[] = [
    { id: 201, cardId: 8, cardNo: 'C-8', planned: 3, made: 0, ops: [], unitKg: null },
    { id: 202, cardId: 9, cardNo: 'C-9', planned: 5, made: 4, ops: [], unitKg: null },
  ];
  const ops: CardOpIn[] = [
    { id: 21, cardId: 8, operation: 'SHEARING', sequence: 1, planned: 3, plannedKg: null, done: 0 },
    { id: 22, cardId: 8, operation: 'BENDING', sequence: 2, planned: 3, plannedKg: null, done: 0 },
    { id: 23, cardId: 9, operation: 'SHEARING', sequence: 1, planned: 5, plannedKg: null, done: 4 },
  ];
  const r = planCardReduction(lines, ops, 6);
  assert.deepEqual(r.lines.map((l) => [l.cardNo, l.newPlanned, l.closed]), [['C-8', 0, true], ['C-9', 4, false]]);
  assert.equal(r.left, 2, 'only 4 uncut pieces were on the cards');
  // No route on the line: the card's first operation comes down.
  assert.deepEqual(r.ops.map((o) => [o.id, o.newPlanned]), [[21, 0], [23, 4]]);
});

// ------------------------------------------------------------------ indent

const line = (o: Partial<IndentLineIn> & { id: number }): IndentLineIn => ({
  indentNo: 'IND-5-1', status: 'DRAFT', orderedToKind: 'NOT_ORDERED', onPo: null, bars: 3, bufferBars: 0, barLengthMm: 6000, kgPerM: 5.8, wtKg: 104.4,
  pieces: [{ markNo: 'B2', lengthMm: 1950, pcs: 9 }], taken: new Map(), ...o,
});

test('indent: Draft line re-nested on the pieces left; issued line never changed – excess listed', () => {
  const draft = line({ id: 1 });
  const issued = line({ id: 2, indentNo: 'IND-5-2', status: 'ISSUED', bars: 2, pieces: [{ markNo: 'B2', lengthMm: 1950, pcs: 6 }] });
  const r = planIndentReduction([issued, draft], 'B2', 5, CUT);
  assert.equal(r.changes.length, 1, 'Draft line first');
  const c = r.changes[0];
  assert.equal(c.id, 1);
  assert.equal(c.take, 5);
  assert.equal(c.newBars, barsToBuy([{ markNo: 'B2', lengthMm: 1950, qty: 4 }], 6000, CUT));
  assert.ok(c.newBars < c.oldBars);
  assert.equal(r.excess.length, 0);

  // More pieces from stock than the Draft line carries: the rest is excess on the issued line (not changed).
  const r2 = planIndentReduction([issued, draft], 'B2', 12, CUT);
  assert.deepEqual(r2.changes.map((x) => [x.id, x.take, x.newBars, x.toStock]), [[1, 9, 0, true]]);
  assert.deepEqual(r2.excess, [{ id: 2, indentNo: 'IND-5-2', take: 3, kg: 33.93, why: 'indent already issued' }]);
  assert.equal(excessText(r2.excess[0]), 'indent already issued – excess 3 pcs / 33.93 kg');
  assert.equal(r2.left, 0);

  // Only an issued indent / a line on a PO: nothing changed, everything listed.
  const po = line({ id: 3, onPo: 'R-PO-138', orderedToKind: 'SUPPLIER' });
  const r3 = planIndentReduction([issued, po], 'B2', 4, CUT);
  assert.equal(r3.changes.length, 0);
  assert.deepEqual(r3.excess.map((e) => [e.id, e.take, e.why]), [[2, 4, 'indent already issued']]);
  const r4 = planIndentReduction([po], 'B2', 2, CUT);
  assert.equal(r4.excess[0].why, 'on a PO (R-PO-138)');
});

test('indent: pieces taken before (notes) count – no double take, bars follow every take', () => {
  const note = `bought locally · ${coverNote('A12', 'B2', 3)} · ${reduceNote(31, 2)} (B2) · ${coverNote('R4', 'C 7', 1)}`;
  const taken = takenFromNote(note);
  assert.equal(taken.get('B2'), 5);
  assert.equal(taken.get('C7'), 1);
  const l = line({ id: 1, taken });
  assert.equal(indentMarkOpen(l, 'B2'), 4);
  const r = planIndentReduction([l], 'B2', 6, CUT);
  assert.equal(r.changes[0].take, 4, 'only the 4 pieces still on the line');
  assert.equal(r.left, 2);
  assert.equal(r.changes[0].newBars, 0);
  // Second mark on a nested line: the bars come down only when both takes free a bar.
  const mixed = line({ id: 9, bars: 2, pieces: [{ markNo: 'B2', lengthMm: 2900, pcs: 2 }, { markNo: 'B3', lengthMm: 2900, pcs: 2 }] });
  const a1 = indentLineAfterTake(mixed, 'B2', 1, CUT);
  assert.equal(a1.newBars, 2);
  const after = { ...mixed, taken: new Map([['B2', 1]]) };
  const a2 = indentLineAfterTake(after, 'B3', 1, CUT);
  assert.equal(a2.newBars, 1, 'B2 −1 (noted) + B3 −1 = one bar less');
  // A line already From stock is left alone.
  const fs = planIndentReduction([line({ id: 5, orderedToKind: 'STOCK' })], 'B2', 2, CUT);
  assert.equal(fs.changes.length + fs.excess.length, 0);
  assert.equal(fs.same.length, 1);
});

test('a reduced job line is never on hold: the galvanised parts note comes off hold_reason, a real hold stays', () => {
  const only = stripAbsHoldNote(`${reduceNote(31, 4)} | ${reduceNote(31, 2)}`);
  assert.deepEqual(only, { hold: null, notes: [reduceNote(31, 4), reduceNote(31, 2)], reqs: [31] });
  const mixed = stripAbsHoldNote(`Drawing detail missing | ${reduceNote(32, 3)}`);
  assert.equal(mixed.hold, 'Drawing detail missing');
  assert.deepEqual(mixed.reqs, [32]);
  assert.deepEqual(stripAbsHoldNote('Material to come (new RM)'), { hold: 'Material to come (new RM)', notes: [], reqs: [] });
  assert.deepEqual(stripAbsHoldNote(null), { hold: null, notes: [], reqs: [] });
  // Card / indent notes of the same job keep counting (nothing reduced twice).
  assert.equal(takenFromNote(`${reduceNote(31, 4)} (B2)`).get('B2'), 4);
});

test('texts: edit_logs value and note', () => {
  assert.equal(coverLogText(7, 'allocation #12', 'B2', 3), '7 – covered from stock – allocation #12 (B2 −3)');
  assert.equal(coverNote('A12', 'B 2', 3), '[FROM STOCK #A12 B_2 −3]');
});

// ------------------------------------------------------------------ STOCK_FIRST_1012 sheets

test('proposal scrap: per bar for bars, per piece for cut pieces', () => {
  const bar = proposalScrap({ sourceKind: 'FREE_BAR', sourceLengthMm: 6000, cutLengthMm: 1950, bars: 2, pcs: 6, leftoverMm: 300, kg: 67.86 });
  assert.equal(bar.scrapMm, 600);
  assert.equal(bar.scrapPct, 5);
  assert.equal(bar.scrapKg, 3.48);
  const piece = proposalScrap({ sourceKind: 'CUT_PIECE', sourceLengthMm: 2000, cutLengthMm: 1950, bars: 3, pcs: 3, leftoverMm: 50, kg: null });
  assert.deepEqual(piece, { scrapMm: 150, scrapKg: null, scrapPct: 2.5 });
});

test('not matched: plain reasons', () => {
  const need = { orderId: 5, poNumber: 'PO-5', markNo: 'B2', sectionKey: 'FL75X6', grade: 'E250', cutLengthMm: 1950, openPcs: 4 };
  const s = { allowanceMm: 10, sameGrade: true };
  assert.equal(whyNotMatched(need, 0, [], s, []), 'no free stock of this section');
  assert.match(whyNotMatched(need, 0, [{ kind: 'OFFCUT', sectionKey: 'FL75X6', grade: 'E250', lengthMm: 1200, nos: 3 }], s, []), /too short \(longest 1200 mm/);
  assert.match(whyNotMatched(need, 0, [{ kind: 'CUT_PIECE', sectionKey: 'FL75X6', grade: null, lengthMm: 1950, nos: 3, markNo: 'A1', use: 'SAME_MARK' }], s, []), /finished \/ galvanised parts of other marks/);
  assert.match(whyNotMatched(need, 0, [{ kind: 'FREE_BAR', sectionKey: 'FL75X6', grade: 'E350', lengthMm: 6000, nos: 1 }], s, []), /another grade/);
  assert.equal(whyNotMatched(need, 1, [{ kind: 'FREE_BAR', sectionKey: 'FL75X6', grade: 'E250', lengthMm: 6000, nos: 1 }], s, ['PO-9']), '1 of 4 pcs from stock; rest: matching stock taken by orders of higher priority / earlier due (PO-9)');
  assert.equal(whyNotMatched(need, 4, [], s, []), 'covered');
});
