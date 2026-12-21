import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  dayMoved,
  cardSplitCheck,
  cardSplitText,
  evaluateTests,
  galvGate,
  mayShowUndo,
  piecesFromBars,
  proportionalSplit,
  rebookGroup,
  REBOOK_TAG,
  stageBuckets,
  stageReady,
  stageTests,
  testSpec,
  undoCheck,
  type UndoIn,
} from '../src/lib/factory/stageFlow';
import { sortRows } from '../src/lib/factory/stageSort';
import type { CheckLine } from '../src/lib/qa/limits';

const obj = (m: Map<string, number>) => Object.fromEntries(m);

describe('order-wise proportional booking (combined bar card)', () => {
  it('splits by the planned pcs; a total equal to the plan gives each mark its plan', () => {
    const s = proportionalSplit(433, [
      { key: 'A', weight: 321, max: 321 },
      { key: 'B', weight: 112, max: 112 },
    ]);
    assert.deepEqual(obj(s.pcs), { A: 321, B: 112 });
    assert.equal(s.left, 0);
  });

  it('a part of the card goes in the same proportion, whole pieces adding up to the total', () => {
    const s = proportionalSplit(40, [
      { key: 'A', weight: 321, max: 321 },
      { key: 'B', weight: 112, max: 112 },
    ]);
    assert.equal(s.pcs.get('A')! + s.pcs.get('B')!, 40);
    assert.deepEqual(obj(s.pcs), { A: 30, B: 10 });
  });

  it('never more than planned per mark: a full mark passes its share to the others', () => {
    const s = proportionalSplit(20, [
      { key: 'A', weight: 100, max: 3 },
      { key: 'B', weight: 100, max: 50 },
    ]);
    assert.deepEqual(obj(s.pcs), { A: 3, B: 17 });
    const over = proportionalSplit(60, [
      { key: 'A', weight: 10, max: 10 },
      { key: 'B', weight: 10, max: 10 },
    ]);
    assert.deepEqual(obj(over.pcs), { A: 10, B: 10 });
    assert.equal(over.left, 40, 'pieces above every balance are left (refused)');
  });

  it('min is kept (pieces a later stage took) and equal weights split evenly in input order', () => {
    const s = proportionalSplit(10, [
      { key: 'A', weight: 1, max: 10, min: 6 },
      { key: 'B', weight: 1, max: 10 },
    ]);
    assert.deepEqual(obj(s.pcs), { A: 6, B: 4 });
    assert.deepEqual(obj(proportionalSplit(10, [{ key: 'A', weight: 1, max: 9 }, { key: 'B', weight: 1, max: 9 }, { key: 'C', weight: 1, max: 9 }]).pcs), { A: 4, B: 3, C: 3 });
  });

  it('bars cut → pieces per order · mark by the card split', () => {
    // PC-261209-001: ISMC 75x40 × 5940 × 545 bars; 4 pcs per bar of 1476 mm over two orders (plan 1636 + 544 = 2180).
    const r = piecesFromBars(10, { plannedBars: 545, lines: [{ key: 'HT-007', planned: 1636, balance: 1636 }, { key: 'HT-022A', planned: 544, balance: 544 }] })!;
    assert.equal(r.perBar, 4);
    assert.equal(r.total, 40);
    assert.deepEqual(obj(r.pcs), { 'HT-007': 30, 'HT-022A': 10 });
    assert.equal(r.left, 0);
    const near = piecesFromBars(10, { plannedBars: 545, lines: [{ key: 'HT-007', planned: 1636, balance: 0 }, { key: 'HT-022A', planned: 544, balance: 5 }] })!;
    assert.deepEqual(obj(near.pcs), { 'HT-007': 0, 'HT-022A': 5 });
    assert.equal(near.left, 35);
    assert.equal(piecesFromBars(3, { plannedBars: 0, lines: [] }), null);
  });
});

describe('"Bar card → orders split" check', () => {
  const line = (key: string, orderId: number, po: string, planned: number, booked: number, lengthMm = 1476) => ({ key, orderId, poNumber: po, markNo: key, lengthMm, planned, booked });

  it('OK when the pieces of a shared length follow the card split', () => {
    const r = cardSplitCheck([line('A', 1, 'PO-1', 321, 150), line('B', 2, 'PO-2', 112, 52)]);
    assert.equal(r.status, 'OK');
    assert.equal(cardSplitText(r), 'PO-1 150/321 · PO-2 52/112 ✓');
  });

  it('OFF SPLIT when one order took the pieces of the other (same length)', () => {
    const r = cardSplitCheck([line('A', 1, 'PO-1', 100, 100), line('B', 2, 'PO-2', 100, 0)]);
    assert.equal(r.status, 'OFF SPLIT');
    assert.equal(r.lines.find((l) => l.key === 'A')!.bySplit, 50);
    assert.equal(r.orders.find((o) => o.orderId === 2)!.bySplit, 50);
  });

  it('OVER PLAN when a mark holds more than planned; different lengths are never compared', () => {
    const r = cardSplitCheck([line('A', 1, 'PO-1', 10, 12, 1000), line('B', 2, 'PO-2', 10, 0, 2000)]);
    assert.equal(r.status, 'OVER PLAN');
    assert.match(r.flags[0], /PO-1 A: 12 booked against 10 planned/);
    assert.equal(cardSplitCheck([line('A', 1, 'PO-1', 10, 10, 1000), line('B', 2, 'PO-2', 10, 0, 2000)]).status, 'OK');
  });
});

describe('re-booking older cutting entries (STAGE_REBOOK_1012)', () => {
  it('moves pieces to the card split, totals unchanged', () => {
    const r = rebookGroup([
      { key: 'A', planned: 100, cut: 100, taken: 0 },
      { key: 'B', planned: 100, cut: 0, taken: 0 },
    ]);
    assert.equal(r.status, 'REBOOK');
    assert.deepEqual(r.lines.map((l) => [l.key, l.old, l.new, l.delta]), [['A', 100, 50, -50], ['B', 0, 50, 50]]);
    assert.equal(r.moved, 50);
    assert.equal(r.lines.reduce((t, l) => t + l.delta, 0), 0);
  });

  it('pieces already taken by the next stage stay on their line', () => {
    const r = rebookGroup([
      { key: 'A', planned: 100, cut: 100, taken: 80 },
      { key: 'B', planned: 100, cut: 0, taken: 0 },
    ]);
    assert.deepEqual(r.lines.map((l) => l.new), [80, 20]);
  });

  it('over the plan: the surplus stays where it was booked; already by the split = OK', () => {
    const r = rebookGroup([
      { key: 'A', planned: 10, cut: 15, taken: 0 },
      { key: 'B', planned: 10, cut: 8, taken: 0 },
    ]);
    assert.deepEqual(r.lines.map((l) => l.new), [13, 10]);
    assert.match(r.lines[0].note, /over plan by 3/);
    assert.equal(rebookGroup([{ key: 'A', planned: 30, cut: 15, taken: 0 }, { key: 'B', planned: 10, cut: 5, taken: 0 }]).status, 'OK');
  });
});

describe('stage readiness (route per mark)', () => {
  it('a stage takes only pieces done at the previous stage of the mark route', () => {
    const route = ['CROPPING', 'PUNCHING', 'BENDING', 'NUMBERING'];
    assert.deepEqual(stageReady({ route, op: 'CROPPING', planned: 50, made: { CROPPING: 20 } }), { ready: 30, prevOp: null, onRoute: true });
    assert.deepEqual(stageReady({ route, op: 'PUNCHING', planned: 50, made: { CROPPING: 20, PUNCHING: 5 } }), { ready: 15, prevOp: 'CROPPING', onRoute: true });
    assert.equal(stageReady({ route, op: 'BENDING', planned: 50, made: { CROPPING: 20, PUNCHING: 5 } }).ready, 5);
    // Pieces of an entry waiting for delete approval are held back.
    assert.equal(stageReady({ route, op: 'PUNCHING', planned: 50, made: { CROPPING: 20 }, held: 8 }).ready, 12);
  });

  it('a mark that skips a stage never shows there; the next stage takes from the stage before', () => {
    const route = ['CROPPING', 'BENDING'];
    assert.deepEqual(stageReady({ route, op: 'PUNCHING', planned: 10, made: { CROPPING: 10 } }), { ready: 0, prevOp: null, onRoute: false });
    assert.equal(stageReady({ route, op: 'BENDING', planned: 10, made: { CROPPING: 10 } }).ready, 10);
  });

  it('hold point 4.1 before galvanising OUT', () => {
    assert.deepEqual(galvGate({ readyOut: 20, gate: false, orderReleased: false, released: 0, sent: 0 }), { clear: 20, waiting: 0, label: 'No 4.1 hold point (no QAP)' });
    assert.equal(galvGate({ readyOut: 20, gate: true, orderReleased: true, released: 0, sent: 0 }).clear, 20);
    assert.deepEqual(galvGate({ readyOut: 20, gate: true, orderReleased: false, released: 30, sent: 18 }), { clear: 12, waiting: 8, label: 'Waiting 4.1 – 8 pcs (12 released)' });
    assert.equal(galvGate({ readyOut: 0, gate: true, orderReleased: false, released: 0, sent: 0 }).label, 'Nothing ready');
  });

  it('one sort hook: P1 marks first, otherwise the order given', () => {
    const rows = [{ k: 'a', markPriority: null }, { k: 'b', markPriority: 2 }, { k: 'c', markPriority: null }, { k: 'd', markPriority: 1 }];
    assert.deepEqual(sortRows(rows).map((r) => r.k), ['d', 'b', 'a', 'c']);
  });
});

describe('completed rows and undo of the last entry', () => {
  it('finished today stays in place; earlier days go to Completed (7 days); older drop out', () => {
    const rows = [
      { k: 'open', balance: 5, doneDay: '2026-12-10' },
      { k: 'today', balance: 0, doneDay: '2026-12-10' },
      { k: 'yesterday', balance: 0, doneDay: '2026-12-09' },
      { k: 'week', balance: 0, doneDay: '2026-12-03' },
      { k: 'old', balance: 0, doneDay: '2026-12-01' },
    ];
    const b = stageBuckets(rows, (r) => r, '2026-12-10');
    assert.deepEqual(b.active.map((r) => r.k), ['open', 'today']);
    assert.deepEqual(b.completed.map((r) => r.k), ['yesterday', 'week']);
  });

  const base: UndoIn = { entry: { id: 9, qty: 12, enteredById: 4, enteredDay: '2026-12-10' }, lastId: 9, user: { id: 4, isAdmin: false }, today: '2026-12-10', laterUse: null };

  it('same day, the maker or Admin, the last entry only', () => {
    assert.deepEqual(undoCheck(base), { ok: true });
    assert.equal(undoCheck({ ...base, user: { id: 5, isAdmin: true } }).ok, true);
    assert.match((undoCheck({ ...base, user: { id: 5, isAdmin: false } }) as { why: string }).why, /person who made the entry or Admin/);
    assert.match((undoCheck({ ...base, lastId: 10 }) as { why: string }).why, /Only the last entry/);
    assert.match((undoCheck({ ...base, entry: { ...base.entry, enteredDay: '2026-12-09' } }) as { why: string }).why, /today only/);
  });

  it('guard: nothing later may depend on it; corrections, re-book rows and pending deletes refused', () => {
    assert.match((undoCheck({ ...base, laterUse: 'Punching on card PC-1 (12 pcs made from it)' }) as { why: string }).why, /used after it: Punching/);
    assert.equal(undoCheck({ ...base, entry: { ...base.entry, qty: -3 } }).ok, false);
    assert.equal(undoCheck({ ...base, entry: { ...base.entry, remark: `${REBOOK_TAG}: 100 → 50` } }).ok, false);
    assert.match((undoCheck({ ...base, pendingDelete: 31 }) as { why: string }).why, /#31/);
    assert.equal(mayShowUndo(base.entry, 9, base.user, '2026-12-10'), true);
    assert.equal(mayShowUndo(base.entry, 9, { id: 7, isAdmin: false }, '2026-12-10'), false);
  });
});

describe('stage tests from the QA check lines', () => {
  const cl = (c: Partial<CheckLine>): CheckLine => ({ code: 'X', label: 'X', qapSl: null, form: 'STAGE', stage: 'DRILLING', readingKeys: ['x'], refKey: null, minValue: null, maxValue: null, tolMinus: null, tolPlus: null, tolPct: false, unit: 'mm', sampling: 'NONE', sampleN: null, sampleM: null, active: true, ...c });
  const lines = [
    cl({ code: 'CUT_LEN', label: 'Cut length vs drawing', stage: 'CUTTING', readingKeys: ['actLength'], refKey: 'drgLength', tolMinus: 2, tolPlus: 2 }),
    cl({ code: 'HOLE_DIA', label: 'Hole diameter', readingKeys: ['holeDia'], tolMinus: 0, tolPlus: 1 }),
    cl({ code: 'HOLE_PITCH', label: 'Hole pitch / gauge', readingKeys: ['pitch'], tolMinus: 1, tolPlus: 1 }),
    cl({ code: 'GALV_EACH', label: 'Coating', form: 'GALVANIZING', stage: null, readingKeys: ['r1'], minValue: 70 }),
  ];

  it('the check lines of the stage; cut length is the sample length (not asked twice)', () => {
    assert.deepEqual(stageTests(lines, 'PUNCHING').map((l) => l.code), ['HOLE_DIA', 'HOLE_PITCH']);
    assert.deepEqual(stageTests(lines, 'CROPPING'), []);
    assert.deepEqual(stageTests(lines, 'NUMBERING'), []);
    assert.equal(testSpec(lines[1]), 'required −0 / +1 mm');
    assert.equal(testSpec(lines[2]), '±1 mm of required');
  });

  it('readings out of limits = Not OK; a reading without a required value is not judged', () => {
    const ok = evaluateTests(stageTests(lines, 'PUNCHING'), { HOLE_DIA: '18 / 18.6', HOLE_PITCH: '60 / 60.5' });
    assert.equal(ok.fail, false);
    assert.match(ok.text, /Hole diameter 18 \/ 18.6 mm \(18–19\) OK/);
    const bad = evaluateTests(stageTests(lines, 'PUNCHING'), { HOLE_DIA: '18 / 19.4' });
    assert.equal(bad.fail, true);
    assert.match(bad.text, /NOT OK/);
    const none = evaluateTests(stageTests(lines, 'PUNCHING'), { HOLE_PITCH: '60.4' });
    assert.equal(none.rows[0].ok, null);
    assert.equal(none.fail, false);
  });
});

describe('Factory summary – what moved at a stage today', () => {
  it('bar cards and line items are counted once; reversed and re-book correction entries are not work of the day', () => {
    const r = dayMoved([
      { cardId: 1, cardLineId: 11, qty: 40 },
      { cardId: 1, cardLineId: 11, qty: 20 },
      { cardId: 1, cardLineId: 12, qty: 10 },
      { cardId: 2, cardLineId: 21, qty: 5 },
      { cardId: 3, cardLineId: 31, qty: -5 },
      { cardId: 4, cardLineId: 41, qty: 8, remark: REBOOK_TAG + ' run 3' },
      { cardId: null, cardLineId: null, qty: 6 },
    ]);
    assert.deepEqual(r, { cards: 2, lines: 3, pcs: 81 });
    assert.deepEqual(dayMoved([]), { cards: 0, lines: 0, pcs: 0 });
  });
});
