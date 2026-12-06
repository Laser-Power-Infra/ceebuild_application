import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GI_ABOVE_LABEL, giBasis, giClass, parseGiBasis, pickGiContract, type GiLine } from '../src/lib/accounts/giContract';
import { matchJobBill } from '../src/lib/accounts/billMatch';

const L = (o: Partial<GiLine>): GiLine => ({ item: 'FLAT 5-10 MM', spec: 'IS', zincPct: 12, rate: 6, effectiveFrom: '2026-12-01', validTo: null, ...o });
const tol = { qtyPct: 1, ratePct: 1 };
const gi = { tolPct: 0, label: GI_ABOVE_LABEL, source: 'GI master' };

test('basis text round trip and item type', () => {
  assert.deepEqual(parseGiBasis(giBasis('CS', 21)), { spec: 'CS', zincPct: 21 });
  assert.equal(giClass('FLAT CLAMP 3 MM'), 'THIN');
  assert.equal(giClass('TUBE 40 MM X 3.2'), 'PIPE');
  assert.equal(giClass('ANGLE / CHANNEL 5-6 MM'), 'STRUCTURAL');
  assert.equal(giClass('GALVANISING CHARGES'), null);
});

test('contract line of a bill: in force on the date, item / spec when named, else the highest', () => {
  const lines = [L({ item: 'FLAT 5-10 MM', rate: 6 }), L({ item: 'FLAT CLAMP 3 MM', rate: 6.5 }), L({ item: 'FLAT 5-10 MM', spec: 'CS', rate: 5 }), L({ item: 'PIPE 40 NB', rate: 7, effectiveFrom: '2027-01-01' })];
  assert.equal(pickGiContract(lines, '2026-11-30', 'x'), null, 'nothing in force before 01-12-2026');
  assert.equal(pickGiContract(lines, '2026-12-05', 'GALVANISING CHARGES')!.rate, 6.5);
  assert.equal(pickGiContract(lines, '2026-12-05', 'GALVANISING CHARGES FLAT 50X8 CS 40 micron')!.rate, 5);
  assert.equal(pickGiContract(lines, '2026-12-05', 'MS FLAT CLAMP 25X3')!.rate, 6.5);
});

test('DC Power Rs 10/kg against the Rs 6 contract = above contract, debit note candidate (0 % tolerance)', () => {
  const m = matchJobBill({ receivedQty: 930, sentQty: null, billedQty: 930, billedAmount: 9300, contractRate: 6, deductions: [], tol, contract: gi });
  assert.equal(m.status, 'DIFFERENCE');
  assert.equal(m.deductions[0].label, GI_ABOVE_LABEL);
  assert.equal(m.deductions[0].amount, 3720);
  const ok = matchJobBill({ receivedQty: 1000, sentQty: null, billedQty: 1000, billedAmount: 6005, contractRate: 6, deductions: [], tol, contract: gi });
  assert.equal(ok.status, 'DIFFERENCE', 'Rs 6.01 is above a Rs 6 contract at 0 %');
});

test('no qty in the Tally bill: rate on the challan weight, never amount ÷ 1', () => {
  const m = matchJobBill({ receivedQty: 930, sentQty: null, billedQty: null, billedAmount: 9300, contractRate: 6, deductions: [], tol, contract: gi });
  assert.equal(m.billRate, 10);
  assert.ok(m.notes.some((n) => /No qty in Tally bill/.test(n)));
  assert.equal(m.deductions[0].label, GI_ABOVE_LABEL);
  const none = matchJobBill({ receivedQty: 0, sentQty: null, billedQty: null, billedAmount: 9300, contractRate: 6, deductions: [], tol, contract: gi });
  assert.equal(none.billRate, null);
  assert.equal(none.status, 'NO_RECEIPT');
});
