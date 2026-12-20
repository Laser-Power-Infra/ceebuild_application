import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPatternAdds,
  applyToleranceToPatterns,
  cardScrapStats,
  fillCardRemnants,
  isReviewDay,
  NO_TOLERANCE,
  pieceFits,
  rankNeeds,
  remnantKind,
  remnantMm,
  reviewSummaryText,
  toleranceCheck,
  toleranceFillCard,
  tolerancePlusMm,
  waRecipients,
  type CardPattern,
  type DrawingTolerance,
  type ReviewNeed,
  type ReviewSettings,
  type TolMark,
} from '../src/lib/planning/cuttingReview';
import { payloadProblem, requestSummary } from '../src/lib/approvalRequests';

const S: ReviewSettings = { kerfMm: 3, endAllowanceMm: 0, minOffcutMm: 300, maxPiecesPerBar: 0, stepMm: 1 };
const N = (o: Partial<ReviewNeed>): ReviewNeed => ({ key: 'n', orderId: 1, poNumber: 'PO1', markNo: 'M1', lengthMm: 1000, open: 1, priorityRank: 2, due: null, partCode: null, unitWtKg: 1, ...o });
const tag = (key: string, lengthMm: number, orderId = 9, markNo = key.toUpperCase()) => ({ key, lengthMm, orderId, poNumber: `PO${orderId}`, markNo });
const P = (cuts: [string, number][], bars: number): CardPattern => ({ cuts: cuts.map((c) => c[1]), tags: cuts.map(([k, l]) => tag(k, l)), bars });

test('remnant = bar − pieces − kerf between cuts − end allowance; a piece fits with its kerf', () => {
  assert.equal(remnantMm(6000, [2500, 2500], S), 997);
  assert.equal(remnantMm(6000, [2500, 2500], { kerfMm: 3, endAllowanceMm: 10 }), 987);
  assert.equal(pieceFits(6000, [2500, 2500], 994, S), true); // 5003 + 3 + 994 = 6000
  assert.equal(pieceFits(6000, [2500, 2500], 995, S), false);
  assert.equal(remnantKind(350, 300), 'OFFCUT');
  assert.equal(remnantKind(120, 300), 'SCRAP');
  assert.equal(remnantKind(0, 300), 'NONE');
});

test("Puja's order: priority, due date, common part code, then the longest piece", () => {
  const r = rankNeeds(
    [
      N({ key: 'low', priorityRank: 3, lengthMm: 2000 }),
      N({ key: 'late', due: '2026-12-30', lengthMm: 1500 }),
      N({ key: 'early-short', due: '2026-12-15', lengthMm: 300 }),
      N({ key: 'early-long', due: '2026-12-15', lengthMm: 900 }),
      N({ key: 'early-common', due: '2026-12-15', lengthMm: 200, partCode: 'P-0231' }),
      N({ key: 'high', priorityRank: 1, lengthMm: 100 }),
    ],
    new Set(['P-0231']),
  );
  assert.deepEqual(r.map((x) => x.key), ['high', 'early-common', 'early-long', 'early-short', 'late', 'low']);
});

test('remnant fill: high priority first, then the longest that still fits; never above the open balance', () => {
  // 2 bars of 6000 cut 2 x 2500 -> 997 mm remnant each.
  const f = fillCardRemnants([P([['x', 2500], ['x', 2500]], 2)], 6000, [N({ key: 'a', lengthMm: 900, open: 1, unitWtKg: 4.2 }), N({ key: 'b', lengthMm: 400, open: 1, priorityRank: 1, unitWtKg: 1.9 })], S);
  assert.equal(f.pieces, 2);
  assert.equal(f.alloc.get('b'), 1);
  assert.equal(f.alloc.get('a'), 1);
  assert.equal(f.kg, 6.1);
  assert.deepEqual(f.bars.map((b) => [b.remnantBeforeMm, b.remnantAfterMm, b.added.map((t) => t.key).join()]), [
    [997, 594, 'b'],
    [997, 94, 'a'],
  ]);
  assert.equal(f.remnantBeforeMm, 1994);
  assert.equal(f.remnantAfterMm, 688);
  // Two different additions on the same pattern = two changes of one bar each.
  assert.deepEqual(f.changes.map((c) => [c.sig, c.bars, c.add.map((t) => t.key).join()]), [
    ['x|x', 1, 'b'],
    ['x|x', 1, 'a'],
  ]);
  assert.equal(f.patterns.reduce((a, p) => a + p.bars, 0), 2);
});

test('remnant fill: the same addition on several bars is one change; max pieces per bar respected', () => {
  const f = fillCardRemnants([P([['x', 2500], ['x', 2500]], 3)], 6000, [N({ key: 'a', lengthMm: 450, open: 10 })], S);
  // 997 -> 2 x 450 per bar (2 x 453 = 906), 3 bars.
  assert.equal(f.pieces, 6);
  assert.deepEqual(f.changes.map((c) => [c.bars, c.add.length]), [[3, 2]]);
  const capped = fillCardRemnants([P([['x', 2500], ['x', 2500]], 3)], 6000, [N({ key: 'a', lengthMm: 450, open: 10 })], { ...S, maxPiecesPerBar: 3 });
  assert.equal(capped.pieces, 3);
  const none = fillCardRemnants([P([['x', 2500], ['x', 2500]], 1)], 6000, [N({ key: 'a', lengthMm: 995, open: 10 })], S);
  assert.equal(none.pieces, 0);
  assert.equal(none.changes.length, 0);
});

test('remnant fill: bars without order tags (old plans) are never changed', () => {
  const f = fillCardRemnants([{ cuts: [2500, 2500], bars: 2 }], 6000, [N({ key: 'a', lengthMm: 400, open: 5 })], S);
  assert.equal(f.pieces, 0);
  assert.deepEqual(f.patterns, [{ cuts: [2500, 2500], bars: 2 }]);
});

test('apply re-checks on the current card: pattern found by its keys, pieces of a line at its current length', () => {
  const cur = [P([['x', 2500], ['x', 2500]], 2)];
  const out = applyPatternAdds(cur, [{ sig: 'x|x', bars: 1, add: [tag('a', 900, 1, 'A')] }], 6000, S);
  assert.equal(out.reduce((a, p) => a + p.bars, 0), 2);
  assert.ok(out.some((p) => p.cuts.join() === '2500,2500,900' && p.bars === 1));
  assert.ok(out.some((p) => p.cuts.join() === '2500,2500' && p.bars === 1));
  // A line already on the card lengthened to 990 meanwhile: the added piece is cut at 990 – still fits (997).
  const longer = applyPatternAdds(cur, [{ sig: 'x|x', bars: 1, add: [tag('a', 900, 1, 'A')] }], 6000, S, (k, l) => (k === 'a' ? 990 : l));
  assert.ok(longer.some((p) => p.cuts.includes(990)));
  assert.throws(() => applyPatternAdds(cur, [{ sig: 'x|x', bars: 1, add: [tag('a', 900, 1, 'A')] }], 6000, S, () => 995), /no longer fits/);
  assert.throws(() => applyPatternAdds(cur, [{ sig: 'y|y', bars: 1, add: [tag('a', 900)] }], 6000, S), /changed/);
  assert.throws(() => applyPatternAdds(cur, [{ sig: 'x|x', bars: 3, add: [tag('a', 900)] }], 6000, S), /changed/);
});

test('drawing tolerance in mm: % on the nominal length rounded DOWN to the machine step, mm as is', () => {
  assert.equal(tolerancePlusMm({ type: 'PCT', plus: 1 }, 1832), 18); // 18.32
  assert.equal(tolerancePlusMm({ type: 'PCT', plus: 1 }, 1800), 18); // float guard
  assert.equal(tolerancePlusMm({ type: 'PCT', plus: 1 }, 1832, 5), 15);
  assert.equal(tolerancePlusMm({ type: 'MM', plus: 2 }, 1832), 2);
  assert.equal(tolerancePlusMm({ type: 'MM', plus: 0.5 }, 1832), 0); // below one machine step
});

const T = (o: Partial<DrawingTolerance> = {}): DrawingTolerance => ({ type: 'PCT', plus: 1, minus: 1, drawingNo: 'RDSS/ASSAM/22', revision: '2', readFrom: 'NOTE', appliesToLength: true, status: 'CONFIRMED', ...o });
const A = { drawingNo: 'RDSS / ASSAM / 22', revision: 'R2', approved: true };

test('tolerance only from the mark’s own approved drawing, confirmed, on the overall length', () => {
  assert.deepEqual(toleranceCheck(T(), A, 1832).plusMm, 18);
  assert.equal(toleranceCheck(T(), A, 1832).flag, null);
  assert.equal(toleranceCheck(null, A, 1832).flag, NO_TOLERANCE);
  assert.equal(toleranceCheck(T({ status: 'NONE' }), A, 1832).flag, NO_TOLERANCE);
  assert.match(toleranceCheck(T(), null, 1832).flag!, /approved drawing not available/);
  assert.match(toleranceCheck(T(), { ...A, approved: false }, 1832).flag!, /not available/);
  assert.match(toleranceCheck(T({ status: 'TO_CONFIRM' }), A, 1832).flag!, /confirm before use/);
  assert.match(toleranceCheck(T({ drawingNo: 'EPC-PD-2023-HT-015' }), A, 1832).flag!, /not the mark's approved drawing/);
  assert.match(toleranceCheck(T({ revision: '1' }), A, 1832).flag!, /rev 1, approved drawing is rev R2/);
  assert.match(toleranceCheck(T({ appliesToLength: false }), A, 1832).flag!, /both ends/);
  for (const bad of [null, T({ status: 'TO_CONFIRM' }), T({ appliesToLength: false })]) assert.equal(toleranceCheck(bad, A, 1832).plusMm, 0);
});

const M = (o: Partial<TolMark>): TolMark => ({ key: 'm', orderId: 1, poNumber: 'PO1', markNo: 'M', nominalMm: 1000, plusMm: 0, kgPerM: 2, flag: null, text: '+1 %', ...o });

test('tolerance fill: largest plus first, scrap remnant only, one cut length per mark, kg gained', () => {
  // 2050 bar, 1000 + 1000 + kerf 3 = 2003 -> 47 mm scrap remnant.
  const pats = [P([['k1', 1000], ['k2', 1000]], 4)];
  const r = toleranceFillCard(pats, 2050, [M({ key: 'k1', markNo: 'K1', plusMm: 10 }), M({ key: 'k2', markNo: 'K2', plusMm: 40 })], S);
  assert.deepEqual(r.rows.map((x) => [x.key, x.extraMm, x.cutMm, x.pcs]), [
    ['k2', 40, 1040, 4],
    ['k1', 7, 1007, 4],
  ]);
  assert.equal(r.kg, 0.376); // (40 + 7) mm x 4 pcs x 2 kg/m
  assert.equal(r.remnantAfterMm, 0);
  // Machine step 5 mm: 7 left -> 5.
  const s5 = toleranceFillCard(pats, 2050, [M({ key: 'k1', plusMm: 10 }), M({ key: 'k2', plusMm: 40 })], { ...S, stepMm: 5 });
  assert.deepEqual(s5.rows.map((x) => x.extraMm), [40, 5]);
  // A flagged mark (no tolerance in the drawing) is never lengthened.
  const fl = toleranceFillCard(pats, 2050, [M({ key: 'k1', plusMm: 10, flag: NO_TOLERANCE }), M({ key: 'k2', plusMm: 0, flag: NO_TOLERANCE })], S);
  assert.equal(fl.rows.length, 0);
});

test('tolerance fill: an offcut that goes to stock is kept; the least any bar allows for a mark on several bars', () => {
  // 6000 bar, 3 x 1832 = 5502 -> 498 mm remnant = offcut (>= 300): not spread.
  const keep = toleranceFillCard([P([['m', 1832], ['m', 1832], ['m', 1832]], 2)], 6000, [M({ key: 'm', nominalMm: 1832, plusMm: 18 })], S);
  assert.equal(keep.rows.length, 0);
  // 5600 bar -> 98 mm scrap: +18 each (3 x 18 = 54).
  const fill = toleranceFillCard([P([['m', 1832], ['m', 1832], ['m', 1832]], 2)], 5600, [M({ key: 'm', nominalMm: 1832, plusMm: 18 })], S);
  assert.deepEqual(fill.rows.map((x) => [x.extraMm, x.pcs]), [[18, 6]]);
  // Same mark on a tighter pattern (2 pcs, 10 mm scrap): +5 for every piece of the mark on the card.
  const two = toleranceFillCard([P([['m', 1832], ['m', 1832], ['m', 1832]], 1), P([['m', 1832], ['m', 1832], ['z', 1919]], 1)], 5600, [M({ key: 'm', nominalMm: 1832, plusMm: 18 })], S);
  // pattern 2: 1832 + 1832 + 1919 + 6 = 5589 -> 11 mm; 2 pieces -> 5 mm each.
  assert.deepEqual(two.rows.map((x) => [x.extraMm, x.pcs]), [[5, 5]]);
});

test('apply of a tolerance fill on the current card: fits, never turns a stock offcut into scrap', () => {
  const cur = [P([['m', 1832], ['m', 1832], ['m', 1832]], 2)];
  const out = applyToleranceToPatterns(cur, [{ key: 'm', nominalMm: 1832, cutMm: 1850, markNo: 'M' }], 5600, S);
  assert.deepEqual(out[0].cuts, [1850, 1850, 1850]);
  assert.throws(() => applyToleranceToPatterns(cur, [{ key: 'm', nominalMm: 1832, cutMm: 1870, markNo: 'M' }], 5600, S), /no longer fit/);
  assert.throws(() => applyToleranceToPatterns(cur, [{ key: 'm', nominalMm: 1832, cutMm: 1900, markNo: 'M' }], 6000, S, 300), /offcut/);
  // Pieces at another length (already lengthened) are left alone.
  assert.deepEqual(applyToleranceToPatterns([P([['m', 1850]], 1)], [{ key: 'm', nominalMm: 1832, cutMm: 1850, markNo: 'M' }], 5600, S)[0].cuts, [1850]);
});

test('card scrap stats over all bars', () => {
  const st = cardScrapStats([P([['x', 2500], ['x', 2500]], 2), P([['x', 2500], ['y', 3000]], 1)], 6000, S);
  assert.equal(st.bars, 3);
  assert.equal(st.remnantMm, 997 * 2 + 497);
  assert.equal(st.scrapMm, Math.round((997 * 2 + 497) / 3));
});

test('working days: Sunday and company holidays skipped', () => {
  assert.deepEqual(isReviewDay('2026-12-13', ''), { ok: false, why: 'Sunday' });
  assert.deepEqual(isReviewDay('2026-12-14', '2026-12-25, 2026-12-14'), { ok: false, why: 'company holiday' });
  assert.deepEqual(isReviewDay('2026-12-14', '2026-12-25'), { ok: true, why: null });
});

test('WhatsApp: never to the sending number, valid mobiles once', () => {
  assert.deepEqual(waRecipients(['8820044755', '+91 96747 55238', '88200 44755', 'abc', '9876543210'], '9674755238'), ['918820044755', '919876543210']);
  assert.deepEqual(waRecipients(['9674755238'], '9674755238'), []);
});

test('summary text: counts, kg saved, approvals waiting', () => {
  const t = reviewSummaryText(
    { date: '2026-12-10', cards: 12, bars: 140, beingCut: 2, remnant: { cards: 5, bars: 23, pieces: 41, kg: 312.44 }, tolerance: { cards: 3, marks: 8, kg: 18.2 }, offcut: { orders: 2, pieces: 14, kg: 55 }, missingTolerance: 17, requests: 10, skipped: [] },
    'https://x/review',
  );
  assert.match(t, /6 am cutting review 10-12-2026/);
  assert.match(t, /23 bar\(s\) on 5 card\(s\), 41 pcs, 312\.4 kg saved/);
  assert.match(t, /18\.2 kg billable gained/);
  assert.match(t, /being cut, left as is: 2/);
  assert.match(t, /without drawing tolerance: 17/);
  assert.match(t, /Approvals waiting for Puja: 10 – https:\/\/x\/review/);
});

test('summary text: tolerance fill applied automatically (rule 294)', () => {
  const t = reviewSummaryText(
    { date: '2026-12-21', cards: 4, bars: 60, beingCut: 0, remnant: { cards: 0, bars: 0, pieces: 0, kg: 0 }, tolerance: { cards: 3, marks: 5, kg: 9.4, applied: 3 }, offcut: { orders: 0, pieces: 0, kg: 0 }, missingTolerance: 0, requests: 3, skipped: [] },
    'https://x/review',
  );
  assert.match(t, /9\.4 kg billable gained \(applied automatically on 3 card\(s\)\)/);
});

test('approval request: CUTTING_REVIEW needs a card and its pieces / marks; no order needed', () => {
  assert.equal(payloadProblem('CUTTING_REVIEW', { kind: 'REMNANT_FILL', cardId: 5, changes: [{}] }, null), null);
  assert.match(payloadProblem('CUTTING_REVIEW', { kind: 'REMNANT_FILL', cardId: 5, changes: [] }, null)!, /No piece/);
  assert.match(payloadProblem('CUTTING_REVIEW', { kind: 'X', cardId: 5 }, null)!, /Remnant fill or/);
  assert.match(payloadProblem('CUTTING_REVIEW', { kind: 'TOLERANCE_FILL', cardId: 0, tolerance: [{}] }, null)!, /card is missing/);
  const s = requestSummary('CUTTING_REVIEW', { kind: 'REMNANT_FILL', cardNo: 'PC-261210-003', planNo: 'DP-261210-1', section: 'ISMC 75x40', barLengthMm: 5940, bars: 4, kg: 31.5, pieces: [{ poNumber: 'OZ26826-003', markNo: 'B3', lengthMm: 1490, pcs: 4 }] });
  assert.match(s, /PC-261210-003 \(DP-261210-1\) ISMC 75x40 × 5940: \+4 pcs on 4 bar\(s\) from remnants – B3 1490 ×4 \(OZ26826-003\) – 31.5 kg saved/);
  const t = requestSummary('CUTTING_REVIEW', { kind: 'TOLERANCE_FILL', cardNo: 'PC-1', planNo: 'DP-1', section: 'Flat 75x6', barLengthMm: 5600, kg: 2.1, tolerance: [{ poNumber: 'PO1', markNo: 'M1', nominalMm: 1832, cutMm: 1850 }] });
  assert.match(t, /drawing tolerance fill – PO1 M1 1832→1850 – 2.1 kg billable/);
});
