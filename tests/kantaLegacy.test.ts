import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kantaDocs, kantaForBill, kantaMoves, readKantaRows } from '../src/lib/accounts/kantaLegacy';
import { matchJobBill } from '../src/lib/accounts/billMatch';
import { dedupeMoves, matchBillToMoves, type Move } from '../src/lib/accounts/jwLegacyMatch';

// Invented numbers only (the repository holds no business data).
const H = ['Slip no', 'Flow', 'Party', 'Doc no', 'Doc date', 'Doc kg', 'Vehicle no', 'Weigh date', 'Gross kg', 'Tare kg', 'Net kg', 'Description', 'Remarks'];
const row = (slip: string, flow: string, doc: string, docKg: number | null, net: number, gross: number | null = null, tare: number | null = null) => [slip, flow, 'TEST GALV', doc, '05-11-2026', docKg, 'WB00A0001', '05-11-2026', gross, tare, net, null, null];
const docs = (rows: unknown[][]) => kantaDocs(readKantaRows([H, ...rows]).lines.map((l, id) => ({ ...l, id, partyId: 7 })));

test('a shared slip is split on the document kg and adds up to the net', () => {
  const d = docs([row('0101', 'GALV_OUT', 'C/1', 300, 1000), row('101', 'GALV_OUT', 'C/2', 600, 1000)]);
  assert.deepEqual(d.map((x) => x.kg), [333.333, 666.667]);
});

test('a document weighed in two trips is the sum of its slips', () => {
  const d = docs([row('1', 'GALV_OUT', 'C/3', 500, 200), row('2', 'GALV_OUT', 'C/3', 500, 290)]);
  assert.equal(d.length, 1);
  assert.equal(d[0].kg, 490);
  assert.deepEqual(d[0].slips, ['1', '2']);
});

test('wrong net, unknown flow and repeated rows are skipped with the reason', () => {
  const { lines, skipped } = readKantaRows([H, row('1', 'GALV_IN', 'B/1', 100, 100, 250, 140), row('2', 'XX', 'B/2', 1, 1), row('3', 'GALV_IN', 'B/3', 100, 100), row('3', 'GALV_IN', 'B/3', 100, 100)]);
  assert.equal(lines.length, 1);
  assert.equal(skipped.length, 3);
});

test('zinc, purchases and sales never become a job-work movement', () => {
  assert.equal(kantaMoves(docs([row('1', 'ZINC_OUT', 'Z', 10, 10), row('2', 'SALE', 'S', 10, 10), row('3', 'PURCHASE', 'P', 10, 10)])).length, 0);
});

test('the bill takes the kanta receipt of its own bill no., the gate record of the same challan is not counted again', () => {
  const k = kantaMoves(docs([row('9', 'GALV_IN', '0501/26-27', 1000, 980)]));
  const gate: Move = { id: 'GATE:1', source: 'GATE', dir: 'IN', date: '2026-11-06', partyId: 7, party: 'TEST GALV', kg: 1000, challanNo: 'JI-77', kind: 'GALV' };
  const other: Move = { ...gate, id: 'GATE:2', kg: 700, challanNo: 'JI-78' };
  const kept = dedupeMoves([gate, other, ...k], (a, b) => a.partyId === b.partyId);
  assert.deepEqual(kept.map((m) => m.source + m.kg), ['KANTA980', 'GATE700']);
  assert.equal(kantaForBill('501/26-27', kept, () => true)?.kg, 980);
  assert.equal(kantaForBill('502/26-27', kept, () => true), null);
  // Never used to guess another bill by weight.
  assert.equal(matchBillToMoves({ partyId: 7, party: 'TEST GALV', date: '2026-11-20', kg: 980, kind: 'GALV' }, kept, { windowDays: 60, tolPct: 1, partyOk: () => true }).state, 'NONE');
});

test('a bill below the kanta weight is matched; above it is a difference with its debit note, also at 0 % tolerance', () => {
  const run = (billedQty: number, kanta: boolean) => matchJobBill({ receivedQty: 1000, sentQty: null, billedQty, billedAmount: billedQty * 4, contractRate: null, deductions: [], tol: { qtyPct: 0, ratePct: 1 }, kanta });
  assert.equal(run(980, true).status, 'MATCHED');
  assert.equal(run(1010, true).status, 'DIFFERENCE');
  assert.equal(run(1010, true).debitNote, 40);
  // Other records (gate sheet, Tally) keep the two-way check: a lower bill may mean the wrong receipt.
  assert.equal(run(980, false).status, 'DIFFERENCE');
});
