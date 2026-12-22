import test from 'node:test';
import assert from 'node:assert/strict';
import { bendSizesOf, matchMark, matchMarks, offcutMarkOf, offcutMarkTag, parseWorkLine, planOffcuts, sameMark, workText, type DrawingMark, type MadePiece } from '../src/lib/factory/madeStock';
import { cutPieceUse, holdReasonOf } from '../src/lib/factory/readyParts';

test('one-line entry: holes, slots, sums, arrows', () => {
  const r = parseWorkLine('H18 @ 50, S18/36 @ 50+15 → s18x36 > 2150', 2200);
  assert.deepEqual(r.errors, []);
  assert.equal(workText(r.items), 'H18 @ 50, S18/36 @ 65, S18/36 @ 2150');
  assert.equal(workText(parseWorkLine('H18->50 -> S18/36->65', 2200).items), 'H18 @ 50, S18/36 @ 65');
  assert.equal(parseWorkLine('N @ 40', null).items[0].a, null);
  assert.deepEqual(parseWorkLine('', 2200), { items: [], errors: [] });
});

test('one-line entry: wrong parts are refused, never guessed', () => {
  assert.match(parseWorkLine('H18 @ 50, S18/36 @ 15', 2200).errors[0], /from end A.*50\+15/);
  assert.match(parseWorkLine('H18 @ 2300', 2200).errors[0], /beyond/);
  assert.match(parseWorkLine('S18 @ 50', 2200).errors[0], /width \/ length/);
  assert.match(parseWorkLine('H18/36 @ 50', 2200).errors[0], /one dia/);
  assert.match(parseWorkLine('18 at 50', 2200).errors[0], /not understood/);
  assert.match(parseWorkLine('H18 @ 50 abc', 2200).errors[0], /not understood/);
});

const W = (t: string) => parseWorkLine(t, null).items;
const piece = (o: Partial<MadePiece> = {}): MadePiece => ({ sectionKey: 'ISMC75X40', shape: 'CHANNEL', cutLengthMm: 2200, insideBendMm: null, heightMm: null, work: W('H18 @ 50, S18/36 @ 65'), typedMark: null, ...o });
const mark = (o: Partial<DrawingMark> = {}): DrawingMark => ({ orderId: 2, mark: 'HT-008/R05', sectionKey: 'ISMC75X40', lengthMm: 2200, work: W('H18 @ 50, S18/36 @ 65'), notches: 0, bends: 0, openPcs: 10, ...o });

test('match with the drawing', () => {
  assert.equal(matchMark(piece(), mark(), 2).result, 'SAME');
  assert.equal(matchMark(piece({ work: W('S18/36 @ 2135, H18 @ 2150') }), mark(), 2).result, 'SAME', 'measured from the other end');
  const wrong = matchMark(piece({ work: W('H18 @ 50, H18 @ 65') }), mark(), 2);
  assert.equal(wrong.result, 'DIFFERENT');
  assert.match(wrong.differences[0], /piece has hole 18, drawing slot 18\/36/);
  assert.match(matchMark(piece({ work: W('H18 @ 50') }), mark(), 2).differences[0], /not on the piece/);
  assert.equal(matchMark(piece({ cutLengthMm: 2190 }), mark(), 2).result, 'DIFFERENT');
  assert.equal(matchMark(piece(), mark({ work: null }), 2).result, 'CHECK', 'holes not read = cannot say');
  assert.equal(matchMark(piece({ cutLengthMm: null }), mark(), 2).result, 'CHECK');
  assert.equal(matchMark(piece(), mark({ notches: 1 }), 2).result, 'DIFFERENT');
});

test('clamp: inside bend and height from the mark no.', () => {
  assert.deepEqual(bendSizesOf('EPC-PD-2023-HT-029/925-104x85'), { inside: 104, height: 85 });
  assert.equal(bendSizesOf('HT-029/925-2210'), null);
  const c = piece({ shape: 'CLAMP', sectionKey: 'FLAT50X8', cutLengthMm: 412, insideBendMm: 104, heightMm: 85, work: W('H18 @ 30, H18 @ 382') });
  const d = mark({ mark: 'HT-029/925-104X85', sectionKey: 'FLAT50X8', lengthMm: 412, work: W('H18 @ 30, H18 @ 382'), bends: 4 });
  assert.equal(matchMark(c, d, 2).result, 'SAME');
  assert.match(matchMark({ ...c, heightMm: 40 }, d, 2).differences[0], /height 40, drawing 85/);
  assert.equal(matchMark({ ...c, heightMm: null }, d, 2).result, 'CHECK');
});

test('stamped mark first, other sections never', () => {
  const ms = [mark({ mark: 'HT-009/R07' }), mark({ mark: 'HT-008/R05', lengthMm: 2100 }), mark({ mark: 'X', sectionKey: 'FLAT50X8' })];
  assert.deepEqual(matchMarks(piece({ typedMark: 'r05' }), ms, 2).map((m) => m.mark), ['HT-008/R05', 'HT-009/R07']);
  assert.ok(sameMark('R05', 'HT-008/R05') && !sameMark('5', 'HT-008/R05') && !sameMark('', 'A'));
});

test('assigned offcut: best mark of its own order, never planned twice', () => {
  const needs = [
    { orderId: 2, mark: 'A', sectionKey: 'S', cutLengthMm: 400, openPcs: 2 },
    { orderId: 2, mark: 'B', sectionKey: 'S', cutLengthMm: 700, openPcs: 1 },
    { orderId: 5, mark: 'C', sectionKey: 'S', cutLengthMm: 999, openPcs: 9 },
  ];
  const o = (id: number, orderId = 2, forLengthMm: number | null = null) => ({ id, orderId, sectionKey: 'S', lengthMm: 1000, qty: 1, forLengthMm });
  const p = planOffcuts([o(1), o(2), o(3), o(4, 7)], needs, 3);
  assert.deepEqual([p.get(1)?.mark, p.get(1)?.pcs, p.get(1)?.leftMm], ['A', 2, 194]);
  assert.equal(p.get(2)?.mark, 'B');
  assert.equal(p.get(3), undefined, 'nothing open is left');
  assert.equal(p.get(4), undefined, 'order without a fitting mark');
  assert.equal(planOffcuts([o(1, 2, 700)], needs, 3).get(1)?.mark, 'B', 'kept for a piece length');
  assert.deepEqual(offcutMarkOf(`x ${offcutMarkTag('HT-008/R05', 4)}`), { mark: 'HT-008/R05', pcs: 4 });
});

test('made stock is never given to an order until its mark is settled', () => {
  assert.equal(cutPieceUse('[MADE] Clamp'), 'HOLD');
  assert.equal(cutPieceUse('[MADE OK] Clamp'), 'SAME_MARK');
  assert.match(holdReasonOf('[MADE] Clamp · H18 @ 50'), /mark to be matched/i);
});
