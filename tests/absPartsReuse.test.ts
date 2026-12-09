import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ABS_GROUPS, ABS_JOB_TAG, exMarkText, groupPcs, markWithEx, planAbsReuse, reduceNote, reducePlanned, reducedBefore, reworkDescription, type GroupIn, type ReuseTarget } from '../src/lib/factory/absPartsReuse';
import { GALV_TAG, cutPieceUse, isGalvanisedPiece } from '../src/lib/factory/readyParts';
import { matchOpenStock, type StockSource, type UncoveredNeed } from '../src/lib/satya/openStock';

const group = (key: string, sectionKey: string): GroupIn => ({ ...ABS_GROUPS.find((g) => g.key === key)!, sectionKey });
const target = (t: Partial<ReuseTarget>): ReuseTarget => ({ orderId: 9, poNumber: 'OZ26826-003', rank: 2, due: null, bomPieceId: 1, mark: 'B2', sectionKey: 'FLAT75X6', bomLengthMm: 1870, bomQty: 400, done: 0, ...t });

test('brief totals: 10 B2, 2 A3, 1 A1, 28 TOP-CHNL-11KV, 11 BELTING-ANGLE, 3 BRACING-ANGLE', () => {
  const by = new Map(ABS_GROUPS.map((g) => [g.newMark, groupPcs(g)]));
  assert.deepEqual(Object.fromEntries(by), { B2: 10, A3: 2, A1: 1, 'TOP-CHNL-11KV': 28, 'BELTING-ANGLE': 11, 'BRACING-ANGLE': 3 });
});

test('assigned only up to the open qty (BOM − cut − allocated); the rest stays free', () => {
  const p = planAbsReuse([group('OZ-B2', 'FLAT75X6')], new Map([['OZ-B2', [target({ bomQty: 400, done: 394 })]]]));
  assert.equal(p.allocs.length, 1);
  assert.equal(p.allocs[0].pcs, 6);
  assert.deepEqual(p.balance[0], { groupKey: 'OZ-B2', orderId: 9, poNumber: 'OZ26826-003', mark: 'B2', bomPieceId: 1, bomLengthMm: 1870, bomQty: 400, done: 394, openBefore: 6, assigned: 6, openAfter: 0, why: 'open qty covered' });
  assert.equal(p.left[0].free, 4);
  assert.equal(p.left[0].assigned, 6);
  const none = planAbsReuse([group('OZ-B2', 'FLAT75X6')], new Map([['OZ-B2', [target({ bomQty: 400, done: 400 })]]]));
  assert.equal(none.allocs.length, 0);
  assert.equal(none.left[0].free, 10);
});

test('BOM length first, shorter piece last and flagged; short=free keeps it in store', () => {
  const t = [target({ mark: 'A3', sectionKey: 'ISA75X75X6', bomLengthMm: 2340, bomQty: 300, done: 0 })];
  const p = planAbsReuse([group('OZ-A3', 'ISA75X75X6')], new Map([['OZ-A3', t]]));
  assert.deepEqual(p.allocs[0].takes.map((x) => [x.oldMark, x.pieceLengthMm, x.trimMm, x.shortMm]), [['108 A3', 2340, 0, 0], ['108A3', 2324, 0, 16]]);
  assert.ok(p.flags.some((f) => /16 mm SHORTER/.test(f.flag)));
  const f = planAbsReuse([group('OZ-A3', 'ISA75X75X6')], new Map([['OZ-A3', t]]), { short: 'free' });
  assert.equal(f.allocs[0].pcs, 1);
  assert.equal(f.left.find((l) => l.oldMark === '108A3')!.free, 1);
  assert.match(f.left.find((l) => l.oldMark === '108A3')!.why, /short=free/);
});

test('UPCL split by priority then due date; longer = trim, the BOM length wins over the brief', () => {
  const ts = [
    target({ orderId: 16, poNumber: 'NC26Y-00016', rank: 2, due: '2026-12-20', bomPieceId: 160, mark: 'BRACING-ANGLE', sectionKey: 'ISA50X50X6', bomLengthMm: 2372, bomQty: 2, done: 0 }),
    target({ orderId: 8, poNumber: 'NC26Y-00008', rank: 2, due: '2026-12-15', bomPieceId: 80, mark: 'BRACING-ANGLE', sectionKey: 'ISA50X50X6', bomLengthMm: 2372, bomQty: 1, done: 0 }),
  ];
  const p = planAbsReuse([group('UPCL-BRACE', 'ISA50X50X6')], new Map([['UPCL-BRACE', ts]]));
  // Earlier due date first: NC26Y-00008 takes the 2380 piece (trim 8 mm), NC26Y-00016 the two 2370 (2 mm short, flagged).
  assert.deepEqual(p.allocs.map((a) => [a.poNumber, a.pcs, a.takes.map((x) => `${x.oldMark}:${x.trimMm}/${x.shortMm}`).join(',')]), [
    ['NC26Y-00008', 1, 'STP-DP-3:8/0'],
    ['NC26Y-00016', 2, 'T2-10S:0/2'],
  ]);
  // A higher priority order wins over an earlier due date.
  const q = planAbsReuse([group('UPCL-TOP', 'ISMC100X50')], new Map([['UPCL-TOP', [
    target({ orderId: 8, poNumber: 'NC26Y-00008', rank: 2, due: '2026-12-10', mark: 'TOP-CHNL-11KV', sectionKey: 'ISMC100X50', bomLengthMm: 2200, bomQty: 20, done: 0 }),
    target({ orderId: 16, poNumber: 'NC26Y-00016', rank: 1, due: '2027-01-30', bomPieceId: 2, mark: 'TOP-CHNL-11KV', sectionKey: 'ISMC100X50', bomLengthMm: 2200, bomQty: 20, done: 5 }),
  ]]]));
  assert.deepEqual(q.allocs.map((a) => [a.poNumber, a.pcs]), [['NC26Y-00016', 15], ['NC26Y-00008', 13]]);
  assert.equal(q.left.reduce((s, l) => s + l.free, 0), 0);
  const b = planAbsReuse([group('UPCL-BRACE', 'ISA50X50X6')], new Map([['UPCL-BRACE', [target({ mark: 'BRACING-ANGLE', sectionKey: 'ISA50X50X6', bomLengthMm: 2365, bomQty: 5 })]]]));
  assert.ok(b.flags.some((f) => /BOM length 2365 mm, brief 2372 mm/.test(f.flag)));
  assert.ok(b.allocs[0].takes.every((x) => x.shortMm === 0));
});

test('other section or no receiving line: nothing assigned, flagged', () => {
  const p = planAbsReuse([group('OZ-B2', 'FLAT75X6')], new Map([['OZ-B2', [target({ sectionKey: 'FLAT75X8' })]]]));
  assert.equal(p.allocs.length, 0);
  assert.match(p.flags[0].flag, /other section/);
  const n = planAbsReuse([group('OZ-A1', 'ISA75X75X6')], new Map());
  assert.equal(n.allocs.length, 0);
  assert.equal(n.left[0].free, 1);
  assert.match(n.flags[0].flag, /no BOM line/);
});

test('cutting jobs / cards: named lines first, never below the cut pieces', () => {
  const r = reducePlanned(
    [
      { id: 1, ref: 'J-9-3', planned: 40, floor: 0 },
      { id: 2, ref: 'J-9-10', planned: 8, floor: 5, preferred: true },
    ],
    10,
  );
  assert.deepEqual(r.changes, [
    { id: 2, ref: 'J-9-10', oldPlanned: 8, newPlanned: 5, floor: 5 },
    { id: 1, ref: 'J-9-3', oldPlanned: 40, newPlanned: 33, floor: 0 },
  ]);
  assert.equal(r.left, 0);
  const all = reducePlanned([{ id: 1, ref: 'PC-1', planned: 4, floor: 4 }], 3);
  assert.deepEqual(all, { changes: [], left: 3 });
});

test('earlier reductions are read back from the notes (re-run safe)', () => {
  const notes = [`old reason | ${reduceNote(31, 4)}`, reduceNote(31, 2), reduceNote(32, 9), null];
  assert.equal(reducedBefore(notes, 31), 6);
  assert.equal(reducedBefore(notes, 32), 9);
  assert.equal(reducedBefore(notes, 33), 0);
  assert.ok(reduceNote(31, 4).includes(`[${ABS_JOB_TAG} #31 −4]`));
});

test('new mark (ex old mark) text, plain ASCII', () => {
  assert.equal(exMarkText([{ oldMark: '108-B2', pcs: 10 }]), 'ex 108-B2 x10');
  assert.equal(exMarkText([{ oldMark: 'DTR-2A', pcs: 5 }, { oldMark: 'dtr 2a', pcs: 1 }, { oldMark: 'DP-1', pcs: 6 }]), 'ex DTR-2A x6, DP-1 x6');
  assert.equal(markWithEx('B2', exMarkText([{ oldMark: '108-B2', pcs: 10 }])), 'B2 (ex 108-B2 x10)');
  assert.equal(markWithEx('B2', ''), 'B2');
  const d = reworkDescription({ poNumber: 'OZ26826-003', newMark: 'A3', bomLengthMm: 2340, pcs: 2, takes: [{ pieceIdx: 0, oldMark: '108 A3', pcs: 1, pieceLengthMm: 2340, trimMm: 0, shortMm: 0, rows: [230], note: null }, { pieceIdx: 1, oldMark: '108A3', pcs: 1, pieceLengthMm: 2324, trimMm: 0, shortMm: 16, rows: [276], note: null }] }, 'Angle 75x75x6', 'RDSS/ASSAM/22', 41);
  // "108 A3" and "108A3" are the same old mark written two ways – added up.
  assert.match(d, /A3 \(ex 108 A3 x2\)/);
  assert.match(d, /NO punching on the galvanised surface/);
  assert.match(d, /16 mm SHORT/);
  assert.match(d, /request #41\./);
});

test('galvanised store rows: same mark only, never matched to another mark by the open-stock match', () => {
  const note = `${GALV_TAG} OFFCUT – ready, galvanised, unallocated | old mark 108-B2`;
  assert.equal(cutPieceUse(note), 'SAME_MARK');
  assert.ok(isGalvanisedPiece(note));
  assert.ok(!isGalvanisedPiece('[FINISHED] finished part'));
  const src: StockSource = { kind: 'CUT_PIECE', id: 1, sectionKey: 'FLAT75X6', grade: null, lengthMm: 1870, nos: 10, nablOpen: false, verificationPending: true, markNo: '108-B2', use: cutPieceUse(note) };
  const need: UncoveredNeed = { orderId: 9, poNumber: 'OZ26826-003', bomPieceId: 1, markNo: 'B2', sectionKey: 'FLAT75X6', grade: null, cutLengthMm: 1870, openPcs: 10, unitWtKg: 6.6, partCode: null, priorityRank: 2, due: null };
  assert.equal(matchOpenStock([src], [need], { allowanceMm: 0, sameGrade: false }).length, 0);
});
