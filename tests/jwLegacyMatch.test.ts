import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billChallanRefs, billQtyKg, dedupeMoves, isChargeWord, matchBillToMoves, processLine, rateIncreases, sentFor, sourcesOf, splitChallanRefs, type Move } from '../src/lib/accounts/jwLegacyMatch';

const mv = (o: Partial<Move>): Move => ({ id: 'GATE:1', source: 'GATE', dir: 'IN', date: '2025-05-10', partyId: 5, party: 'SINHA ENTERPRISE', kg: 1000, challanNo: null, kind: 'GALV', ...o });
const partyOk = (m: Move) => m.partyId === 5;
const bill = { partyId: 5, party: 'Sinha Enterprise', date: '2025-06-01', kg: 3000, kind: 'GALV' as const };

test('a word without a digit is a site tag; ARGES (cut from CHARGES) and charge words are neither', () => {
  assert.deepEqual(splitChallanRefs(['ARGES', 'arges', '123/25-26', ' ', 'ARAMBAG']), { refs: ['123/25-26'], siteTags: ['ARAMBAG'] });
  assert.deepEqual(splitChallanRefs(['CHARGES', 'JOB WORK CHARGES', 'LABOUR CHARGES', 'HARGES', 'Labour']), { refs: [], siteTags: [] });
  assert.equal(isChargeWord('ARGES'), true);
  assert.equal(isChargeWord('KHARAGPUR'), false);
});

test('challan / site from the Tally bill narration: whole words only', () => {
  assert.deepEqual(billChallanRefs(['ARGES'], ['BEING JOB WORK CHARGES']), { refs: [], siteTags: [] });
  assert.deepEqual(billChallanRefs([null], ['Being labour charges against ch no 408/1/26-27 & 409/1/26-27 site: ARAMBAG']), { refs: ['408/1/26-27', '409/1/26-27'], siteTags: ['ARAMBAG'] });
  assert.deepEqual(billChallanRefs(['CB/CHALLAN/25-26/177'], ['GALVANISING CHARGES CHALLAN NO. 177']), { refs: ['CB/CHALLAN/25-26/177', '177'], siteTags: [] });
  assert.deepEqual(billChallanRefs(['12, 13 and 14'], [null]), { refs: ['12', '13', '14'], siteTags: [] });
});

test('process line of a bill line', () => {
  assert.equal(processLine('GALVANISING CHARGES'), 'GALVANISING');
  assert.equal(processLine('Job Work Charges - Straightening'), 'STRAIGHTENING');
  assert.equal(processLine('Re-GI without zinc'), 'RE-GALVANISING');
  assert.equal(processLine('JOB WORK CHARGES'), 'JOB WORK');
  assert.equal(billQtyKg(1, 1), null, 'qty 1 = lump sum, no qty');
  assert.equal(billQtyKg(null, 1), null);
  assert.equal(billQtyKg(930, 1), 930);
});

test('rate increases only within the same process line; no qty = listed, never compared', () => {
  const r = rateIncreases(
    [
      { party: 'DC Power', process: 'GALVANISING', date: '2025-04-01', rate: 6, billNo: '1' },
      { party: 'DC Power', process: 'STRAIGHTENING', date: '2025-05-01', rate: 10, billNo: '2' },
      { party: 'DC Power', process: 'GALVANISING', date: '2025-06-01', rate: 6, billNo: '3' },
      { party: 'DC Power', process: 'GALVANISING', date: '2025-07-01', rate: null, billNo: '4' },
    ],
    0,
  );
  assert.equal(r.steps.length, 0, 'straightening at 10 is not a rise of galvanising at 6');
  assert.deepEqual(r.noQty.map((x) => x.billNo), ['4']);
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
