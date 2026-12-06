import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedupeMoves, matchBillToMoves, rateIncreases, sentFor, sourcesOf, splitChallanRefs, type Move } from '../src/lib/accounts/jwLegacyMatch';

const mv = (o: Partial<Move>): Move => ({ id: 'GATE:1', source: 'GATE', dir: 'IN', date: '2025-05-10', partyId: 5, party: 'SINHA ENTERPRISE', kg: 1000, challanNo: null, kind: 'GALV', ...o });
const partyOk = (m: Move) => m.partyId === 5;
const bill = { partyId: 5, party: 'Sinha Enterprise', date: '2025-06-01', kg: 3000, kind: 'GALV' as const };

test('ARGES is a site tag, not a challan no.', () => {
  assert.deepEqual(splitChallanRefs(['ARGES', 'arges', '123/25-26', ' ']), { refs: ['123/25-26'], siteTags: ['ARGES'] });
});

test('one set of receipts within 1 % in the 60-day window auto-links', () => {
  const moves = [
    mv({ id: 'GATE:1', date: '2025-03-01', kg: 3000 }), // outside the window
    mv({ id: 'GATE:2', date: '2025-05-01', kg: 1200 }),
    mv({ id: 'GATE:3', date: '2025-05-10', kg: 1790 }),
    mv({ id: 'GATE:4', date: '2025-05-20', kg: 500, partyId: 9 }), // other party
  ];
  const m = matchBillToMoves(bill, moves, { windowDays: 60, tolPct: 1, partyOk });
  assert.equal(m.state, 'AUTO');
  if (m.state === 'AUTO') assert.deepEqual(m.set.moves.map((x) => x.id), ['GATE:2', 'GATE:3']);
});

test('several fitting sets = unclear (Fix screen); none = nearest receipts listed', () => {
  const moves = [mv({ id: 'a', date: '2025-05-01', kg: 3000 }), mv({ id: 'b', date: '2025-05-20', kg: 2990 })];
  assert.equal(matchBillToMoves(bill, moves, { windowDays: 60, tolPct: 1, partyOk }).state, 'UNCLEAR');
  const n = matchBillToMoves(bill, [mv({ id: 'c', kg: 500 })], { windowDays: 60, tolPct: 1, partyOk });
  assert.equal(n.state, 'NONE');
  if (n.state === 'NONE') assert.equal(n.near[0].id, 'c');
  assert.equal(matchBillToMoves(bill, moves, { windowDays: 60, tolPct: 1, partyOk, used: new Set(['a']) }).state, 'AUTO', 'a receipt used by another bill is out');
});

test('same challan in app and gate sheet is kept once (app first); sent covers received', () => {
  const d = dedupeMoves([mv({ id: 'GATE:1', challanNo: '0045' }), mv({ id: 'APP:G1', source: 'APP', challanNo: '45', date: '2025-05-11' })], (a, b) => a.partyId === b.partyId);
  assert.deepEqual(d.map((x) => x.id), ['APP:G1']);
  const outs = [mv({ id: 'o1', dir: 'OUT', date: '2025-04-01', kg: 900 }), mv({ id: 'o2', dir: 'OUT', date: '2025-04-20', kg: 800, source: 'TALLY' }), mv({ id: 'o3', dir: 'OUT', date: '2025-04-25', kg: 700 })];
  const s = sentFor([mv({ date: '2025-05-10', kg: 1700 })], outs, { windowDays: 60, partyOk, receivedBlackKg: 1650 });
  assert.deepEqual(s.map((x) => x.id), ['o1', 'o2']);
  assert.equal(sourcesOf(s), 'Gate sheet + Tally');
});

test('rate increases between bill dates (per party + process, above tolerance)', () => {
  const r = rateIncreases(
    [
      { party: 'Unique', process: 'GALV', date: '2025-04-01', rate: 3.5, billNo: '1' },
      { party: 'Unique', process: 'GALV', date: '2025-07-01', rate: 3.52, billNo: '2' }, // within 1 %
      { party: 'Unique', process: 'GALV', date: '2025-10-01', rate: 4.0, billNo: '3' },
      { party: 'Sinha', process: 'GALV', date: '2025-04-01', rate: 4.5, billNo: '9' },
      { party: 'Sinha', process: 'GALV', date: '2025-09-01', rate: 4.0, billNo: '10' },
    ],
    1,
  );
  assert.equal(r.steps.length, 1);
  assert.equal(r.steps[0].fromBill, '2');
  assert.equal(r.overall[0].pct, 14.29);
  assert.equal(r.overall.length, 1, 'a rate that fell is not an increase');
});
