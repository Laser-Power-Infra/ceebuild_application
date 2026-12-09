import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ABS_GROUPS,
  ABS_JOB_TAG,
  ABS_STOCK_TEXT,
  absRowNoteKey,
  absStorePieces,
  bomLineQty,
  exMarkText,
  groupPcs,
  markWithEx,
  planAbsReuse,
  reduceNote,
  reducePlanned,
  reducedBefore,
  rejectedMarks,
  reworkDescription,
  takeFromRows,
  type AbsStoreRow,
  type GroupIn,
  type ReusePlan,
  type ReuseTarget,
} from '../src/lib/factory/absPartsReuse';
import { GALV_TAG, cutPieceUse, isGalvanisedPiece, markKey } from '../src/lib/factory/readyParts';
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

// ------------------------------------------------------------------ BOM qty not set (dry run #67) + re-run safety

const KEYS: Record<string, string> = { 'OZ-B2': 'FLAT75X6', 'OZ-A3': 'ISA75X75X6', 'OZ-A1': 'ISA75X75X6', 'UPCL-TOP': 'ISMC100X50', 'UPCL-BELT': 'ISA50X50X6', 'UPCL-BRACE': 'ISA50X50X6' };
const ALL: GroupIn[] = ABS_GROUPS.map((g) => ({ ...g, sectionKey: KEYS[g.key] }));
const UPCL_LINES = [
  { group: 'UPCL-TOP', mark: 'TOP-CHNL-11KV', key: 'ISMC100X50', len: 2200 },
  { group: 'UPCL-BELT', mark: 'BELTING-ANGLE', key: 'ISA50X50X6', len: 1780 },
  { group: 'UPCL-BRACE', mark: 'BRACING-ANGLE', key: 'ISA50X50X6', len: 2372 },
];
type UpclQty = Record<string, Record<8 | 16, number | null>>;
/** OZ26826-003 lines (quantities large enough – the open qty is what counts) + both UPCL POs; `upcl` = qty per PO + mark (null = Sets / Total blank). */
function targetsFor(upcl: UpclQty | null, done: Map<string, number> = new Map(), blocked: Map<string, string> = new Map()) {
  const d = (orderId: number, mark: string) => done.get(`${orderId}|${mark}`) ?? 0;
  const m = new Map<string, ReuseTarget[]>([
    ['OZ-B2', [target({ bomPieceId: 91, mark: 'B2', sectionKey: 'FLAT75X6', bomLengthMm: 1870, bomQty: 600, done: 68 + d(9, 'B2') })]],
    ['OZ-A3', [target({ bomPieceId: 93, mark: 'A3', sectionKey: 'ISA75X75X6', bomLengthMm: 2340, bomQty: 600, done: 201 + d(9, 'A3') })]],
    ['OZ-A1', [target({ bomPieceId: 97, mark: 'A1', sectionKey: 'ISA75X75X6', bomLengthMm: 2340, bomQty: 200, done: 68 + d(9, 'A1') })]],
  ]);
  for (const l of UPCL_LINES) {
    const list: ReuseTarget[] = [];
    for (const [orderId, po, due] of [[8, 'NC26Y-00008', '2026-12-15'], [16, 'NC26Y-00016', '2026-12-20']] as const) {
      const qty = upcl ? upcl[l.mark][orderId] : null;
      list.push(target({ orderId, poNumber: po, due, bomPieceId: orderId * 100 + list.length, mark: l.mark, sectionKey: l.key, bomLengthMm: l.len, bomQty: qty, qtyPerSet: 1, sets: qty, done: d(orderId, l.mark), blocked: blocked.get(`${orderId}|${markKey(l.mark)}`) ?? null }));
    }
    m.set(l.group, list);
  }
  return m;
}
const assignedList = (p: ReusePlan) => p.allocs.map((a) => `${a.poNumber} ${a.newMark} ${a.pcs}`);
/** The first apply's store rows (one per brief line, note as the job writes it). */
const storeRows = (): AbsStoreRow[] =>
  ALL.flatMap((g) => g.pieces.map((p) => ({ g, p }))).map(({ g, p }, i) => ({ id: 500 + i, lengthMm: p.lengthMm, pcs: p.pcs, active: true, note: `[GALVANISED] ${ABS_STOCK_TEXT} | ${absRowNoteKey(g.newMark, p.oldMark)}${g.poKeys.join(' / ')}) | ${ABS_JOB_TAG}` }));
/** Apply of a plan: allocations (PENDING) hold store pcs; done of the marks goes up (pending allocations count as done). */
function applyPlan(p: ReusePlan, rows: Map<string, { id: number; free: number }[]>, held: Map<number, number>, done: Map<string, number>) {
  for (const a of p.allocs) {
    done.set(`${a.orderId}|${a.newMark}`, (done.get(`${a.orderId}|${a.newMark}`) ?? 0) + a.pcs);
    for (const t of a.takes) {
      const splits = takeFromRows(rows.get(`${a.groupKey}|${t.pieceIdx}`) ?? [], t.pcs);
      assert.equal(splits.reduce((s, x) => s + x.pcs, 0), t.pcs, `${a.newMark} ex ${t.oldMark}: store rows hold the pieces`);
      for (const s of splits) held.set(s.id, (held.get(s.id) ?? 0) + s.pcs);
    }
  }
}

test('BOM qty: total, else qty/set × sets; blank / 0 = not set (null), never 1 set', () => {
  assert.equal(bomLineQty(400, 4, 100), 400);
  assert.equal(bomLineQty('400', null, null), 400);
  assert.equal(bomLineQty(null, 2, 100), 200);
  assert.equal(bomLineQty('', '1', '33'), 33);
  // Dry run #67: Qty/set 1, Sets and Total blank – unknown, NOT 1.
  assert.equal(bomLineQty(null, 1, null), null);
  assert.equal(bomLineQty('', '1', ''), null);
  assert.equal(bomLineQty(0, 1, 0), null);
  assert.equal(bomLineQty(undefined, undefined, undefined), null);
  assert.equal(bomLineQty(null, null, 20), null);
});

test('UPCL lines with Qty/set 1 and Sets / Total blank: nothing assigned, flagged, pieces free; OZ26826-003 unchanged', () => {
  const p = planAbsReuse(ALL, targetsFor(null));
  // Order 9 exactly as before: B2 10, A3 2 (one 16 mm short, QC flag), A1 1 (16 mm short, QC flag).
  assert.deepEqual(assignedList(p), ['OZ26826-003 B2 10', 'OZ26826-003 A3 2', 'OZ26826-003 A1 1']);
  assert.equal(p.flags.filter((f) => /16 mm SHORTER than the BOM 2340 mm – QC to check vs the drawing/.test(f.flag)).length, 2);
  // No UPCL allocation at all (before the fix: 1 pc each to TOP-CHNL-11KV / BELTING-ANGLE / BRACING-ANGLE).
  assert.ok(p.allocs.every((a) => a.poNumber === 'OZ26826-003'));
  assert.ok(p.flags.some((f) => f.flag === 'NC26Y-00008 TOP-CHNL-11KV: BOM quantity not set (Qty/set 1, Sets blank) – nothing assigned; set the sets / total qty on the BOM tab and validate, then run this job again'));
  assert.equal(p.flags.filter((f) => /BOM quantity not set \(Qty\/set 1, Sets blank\)/.test(f.flag)).length, 6);
  const b = p.balance.find((x) => x.poNumber === 'NC26Y-00016' && x.mark === 'BRACING-ANGLE')!;
  assert.deepEqual([b.bomQty, b.openBefore, b.assigned, b.openAfter, b.why], [null, null, 0, null, 'BOM qty not set']);
  const upclFree = p.left.filter((l) => l.groupKey.startsWith('UPCL'));
  assert.equal(upclFree.reduce((s, l) => s + l.free, 0), 28 + 11 + 3);
  assert.ok(upclFree.every((l) => l.assigned === 0 && /BOM qty not set/.test(l.why)));
});

test('re-run: after the first apply only the still-free pieces go to the UPCL marks once their qty is set – no duplicate, idempotent', () => {
  // Run 1 (first apply): OZ only, store rows for every brief line.
  const p1 = planAbsReuse(ALL, targetsFor(null));
  const rows = storeRows();
  const held = new Map<number, number>();
  const done = new Map<string, number>();
  const s0 = absStorePieces(ALL, rows, held);
  assert.equal(s0.flags.length, 0);
  applyPlan(p1, s0.rows, held, done);

  // Run 2: the UPCL BOM now has its quantities. OZ pieces are held by the pending request – nothing new for OZ.
  const qty: UpclQty = { 'TOP-CHNL-11KV': { 8: 20, 16: 20 }, 'BELTING-ANGLE': { 8: 4, 16: 4 }, 'BRACING-ANGLE': { 8: 1, 16: 2 } };
  const s1 = absStorePieces(ALL, rows, held);
  assert.equal([...s1.free.entries()].filter(([k]) => k.startsWith('OZ')).reduce((s, [, n]) => s + n, 0), 0);
  const p2 = planAbsReuse(ALL, targetsFor(qty, done), { free: s1.free });
  assert.deepEqual(assignedList(p2), ['NC26Y-00008 TOP-CHNL-11KV 20', 'NC26Y-00016 TOP-CHNL-11KV 8', 'NC26Y-00008 BELTING-ANGLE 4', 'NC26Y-00016 BELTING-ANGLE 4', 'NC26Y-00008 BRACING-ANGLE 1', 'NC26Y-00016 BRACING-ANGLE 2']);
  assert.ok(p2.balance.filter((b) => b.poNumber === 'OZ26826-003').every((b) => b.assigned === 0));
  applyPlan(p2, s1.rows, held, done);
  // Every piece requested once: never more than a store row holds.
  assert.equal([...held.values()].reduce((s, n) => s + n, 0), 13 + 20 + 8 + 4 + 4 + 1 + 2);
  assert.ok([...held.entries()].every(([id, n]) => n <= rows.find((r) => r.id === id)!.pcs));

  // Run 3 (dry run or apply again): nothing new – no second request / rework item for the same pieces.
  const p3 = planAbsReuse(ALL, targetsFor(qty, done), { free: absStorePieces(ALL, rows, held).free });
  assert.equal(p3.allocs.length, 0);
  assert.equal(p3.left.reduce((s, l) => s + l.free, 0), 3);
  assert.ok(p3.left.filter((l) => l.free).every((l) => l.groupKey === 'UPCL-BELT' && /not needed/.test(l.why)));

  // Puja rejects the NC26Y-00016 request: its pieces are free again, but that PO + mark is not proposed again.
  const allocs16 = p2.allocs.filter((a) => a.orderId === 16);
  for (const a of allocs16) {
    done.set(`16|${a.newMark}`, (done.get(`16|${a.newMark}`) ?? 0) - a.pcs);
    for (const t of a.takes) {
      const r = s1.rows.get(`${a.groupKey}|${t.pieceIdx}`)![0];
      held.set(r.id, (held.get(r.id) ?? 0) - t.pcs);
    }
  }
  const blocked = rejectedMarks([{ id: 1, status: 'PENDING' }, { id: 2, status: 'REJECTED', remark: 'not suitable' }], allocs16.map((a) => ({ approvalRequestId: 2, orderId: 16, markNo: a.newMark })));
  assert.equal(blocked.get('16|TOPCHNL11KV'), 'Puja rejected request #2 (not suitable) – not proposed again');
  const p4 = planAbsReuse(ALL, targetsFor(qty, done, blocked), { free: absStorePieces(ALL, rows, held).free });
  assert.equal(p4.allocs.length, 0);
  assert.ok(p4.flags.some((f) => f.flag === 'NC26Y-00016 TOP-CHNL-11KV: Puja rejected request #2 (not suitable) – not proposed again – nothing assigned'));
  assert.equal(p4.left.find((l) => l.groupKey === 'UPCL-TOP' && l.free > 0)?.why, 'kept free – NC26Y-00016 TOP-CHNL-11KV: Puja rejected request #2 (not suitable) – not proposed again');
  assert.equal(p4.left.reduce((s, l) => s + l.free, 0), 3 + 8 + 4 + 2);
});

test('store rows: matched to their brief line by old + new mark and length; inactive = none free; missing / extra rows flagged', () => {
  const rows = storeRows();
  // "108 A3" and "108A3", "DTR-2A" and "68-DTR-2A" are different brief lines.
  const a3 = rows.find((r) => r.note!.includes('old mark 108 A3 –'))!;
  const s = absStorePieces(ALL, rows, new Map([[a3.id, 1]]));
  assert.equal(s.free.get('OZ-A3|0'), 0);
  assert.equal(s.free.get('OZ-A3|1'), 1);
  assert.equal(s.rows.get('UPCL-TOP|1')![0].free, 6);
  assert.equal(s.rows.get('UPCL-TOP|3')![0].free, 1);
  const top = rows.filter((r) => r.note!.includes('for TOP-CHNL-11KV'));
  const t = absStorePieces(ALL, [...rows.filter((r) => r !== top[0]).map((r) => (r === top[1] ? { ...r, active: false, pcs: 0 } : r)), { id: 999, lengthMm: 10, pcs: 1, active: true, note: ABS_JOB_TAG }], new Map());
  assert.equal(t.free.get('UPCL-TOP|0'), 0);
  assert.equal(t.free.get('UPCL-TOP|1'), 0);
  assert.ok(t.flags.some((f) => /no store row for old mark 42dp-4 2200 mm/.test(f.flag)));
  assert.ok(t.flags.some((f) => /Store row #999 .* not matched/.test(f.flag)));
  // Two rows of one brief line: counted together, taken lowest row first.
  const two = [{ id: 1, free: 2 }, { id: 2, free: 5 }];
  assert.deepEqual(takeFromRows(two, 4), [{ id: 1, pcs: 2 }, { id: 2, pcs: 2 }]);
  assert.deepEqual(two, [{ id: 1, free: 0 }, { id: 2, free: 3 }]);
});
