import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costPerOrder, gainBand, itemFit, matchJwBill, normChallan, perGalvaniser, type JwBill, type JwMatchOpts, type JwOrderMove, type JwSale } from '../src/lib/accounts/jwOrderMatch';

const opts = (o: Partial<JwMatchOpts> = {}): JwMatchOpts => ({
  ordersOfRef: (r) => (r === 'PO-1' ? [1] : r === 'PO-DUP' ? [1, 2] : []),
  partyOk: (m) => m.partyId === 9,
  salesDays: 30,
  windowDays: 60,
  kgTolPct: 5,
  runningAt: () => true,
  ...o,
});
const bill = (b: Partial<JwBill> = {}): JwBill => ({ key: 'K', party: 'Sinha Galv', partyId: 9, date: '2026-06-10', refs: [], orderRef: null, kg: 1000, items: ['Galvanising of angle'], ...b });
const mv = (m: Partial<JwOrderMove>): JwOrderMove => ({ id: 'x', source: 'App', dir: 'OUT', date: '2026-06-01', partyId: 9, party: 'Sinha', challanNo: 'C-1', kg: 960, orderIds: [1], ...m });

test('Tally order ref decides and is never overridden', () => {
  const r = matchJwBill(bill({ orderRef: 'PO-1', refs: ['C-2'] }), [mv({ challanNo: 'C-2', orderIds: [5] })], [], opts());
  assert.equal(r.state, 'LINK');
  assert.equal(r.rule, 'REF');
  assert.equal(r.orderId, 1);
});

test('a ref naming two orders is unclear; a ref not in the app is flagged, never matched otherwise', () => {
  assert.equal(matchJwBill(bill({ orderRef: 'PO-DUP' }), [], [], opts()).state, 'UNCLEAR');
  const r = matchJwBill(bill({ orderRef: 'PO-X', refs: ['C-1'] }), [mv({})], [], opts());
  assert.equal(r.state, 'UNCLEAR');
  assert.equal(r.refNotInApp, 'PO-X');
  assert.equal(r.candidates.length, 0);
});

test('challan on the bill -> our OUT challan -> order (same party only, leading zeros ignored)', () => {
  const r = matchJwBill(bill({ refs: ['0045'] }), [mv({ challanNo: '45', orderIds: [3] })], [], opts());
  assert.equal(r.state, 'LINK');
  assert.equal(r.rule, 'CHALLAN');
  assert.equal(r.orderId, 3);
  const other = matchJwBill(bill({ refs: ['45'], kg: null }), [mv({ challanNo: '45', partyId: 7, orderIds: [3] })], [], opts());
  assert.equal(other.state, 'NONE');
  assert.equal(normChallan('dc/0012'), 'DC0012');
});

test('sales after the bill with similar kg and item link; earlier sales or other items do not', () => {
  const sales: JwSale[] = [
    { orderId: 4, date: '2026-06-20', kg: 1020, items: ['MS Angle 50x50x5 GI'] },
    { orderId: 6, date: '2026-06-01', kg: 1000, items: ['MS Angle'] },
    { orderId: 7, date: '2026-06-15', kg: 1000, items: ['Channel 100'] },
  ];
  const r = matchJwBill(bill({ items: ['Angle'] }), [], sales, opts());
  assert.equal(r.state, 'LINK');
  assert.equal(r.rule, 'SALES');
  assert.equal(r.orderId, 4);
});

test('running orders: OUT kg to the galvaniser in the window; two fits = unclear with candidates', () => {
  const one = matchJwBill(bill(), [mv({ orderIds: [8], kg: 980 })], [], opts());
  assert.equal(one.rule, 'RUNNING');
  assert.equal(one.orderId, 8);
  const two = matchJwBill(bill(), [mv({ orderIds: [8], kg: 990 }), mv({ id: 'y', orderIds: [9], kg: 1010 })], [], opts());
  assert.equal(two.state, 'UNCLEAR');
  assert.equal(two.candidates.length, 2);
  const closed = matchJwBill(bill(), [mv({ orderIds: [8], kg: 980 })], [], opts({ runningAt: () => false }));
  assert.equal(closed.state, 'NONE');
});

test('kg far off = nearest hints only (never linked); no qty and no ref = NONE', () => {
  const r = matchJwBill(bill(), [mv({ orderIds: [8], kg: 400 })], [], opts());
  assert.equal(r.state, 'UNCLEAR');
  assert.equal(r.orderId, null);
  assert.equal(matchJwBill(bill({ kg: null }), [], [], opts()).state, 'NONE');
});

test('fix list 8: "–" is no ref; sales of an order that sent material to the galvaniser first; no qty = hints only', async () => {
  const { jwHasRef } = await import('../src/lib/accounts/jwOrderMatch');
  assert.equal(jwHasRef('–'), false);
  assert.equal(jwHasRef('NA'), false);
  assert.equal(jwHasRef('PO-1'), true);
  // "–" in Tally: the challan rule applies.
  assert.equal(matchJwBill(bill({ orderRef: '–', refs: ['45'] }), [mv({ challanNo: '45', orderIds: [3] })], [], opts()).orderId, 3);
  // Two orders sold a similar kg after the bill; only order 4 sent material to this galvaniser before it -> order 4.
  const sales: JwSale[] = [
    { orderId: 4, date: '2026-06-20', kg: 1000, items: ['MS Angle'] },
    { orderId: 5, date: '2026-06-21', kg: 1000, items: ['MS Angle'] },
  ];
  const r = matchJwBill(bill({ items: ['Angle'] }), [mv({ orderIds: [4], kg: 300 })], sales, opts());
  assert.equal(r.state, 'LINK');
  assert.equal(r.rule, 'SALES');
  assert.equal(r.orderId, 4);
  // No qty in the Tally bill: the orders that sent material are listed, never linked.
  const h = matchJwBill(bill({ kg: null }), [mv({ orderIds: [8], kg: 980 })], [], opts());
  assert.equal(h.state, 'UNCLEAR');
  assert.equal(h.orderId, null);
  assert.deepEqual(h.candidates.map((c) => c.orderId), [8]);
});

test('item fit ignores process words', () => {
  assert.equal(itemFit(['Galvanising charges'], ['anything']), 1);
  assert.equal(itemFit(['Angle'], ['MS ANGLE 65X65']), 1);
  assert.equal(itemFit(['Angle'], ['Channel']), 0);
});

test('back-mapping: cost per order, Rs/kg and weight gain per galvaniser, band', () => {
  const bills = [
    { party: 'Sinha', orderId: 1, date: '2026-01-01', amount: 4030, kg: 1000, blackKg: 960 },
    { party: 'Sinha', orderId: 1, date: '2026-02-01', amount: 2015, kg: 500, blackKg: 480 },
    { party: 'DC Power', orderId: 2, date: '2026-02-01', amount: 6000, kg: 600, blackKg: null },
  ];
  const po = costPerOrder(bills);
  assert.equal(po[0].orderId, 1);
  assert.equal(po[0].amount, 6045);
  assert.equal(po[0].rsPerKg, 4.03);
  const g = perGalvaniser(bills);
  const s = g.find((x) => x.party === 'Sinha')!;
  assert.equal(s.rsPerKg, 4.03);
  assert.ok(Math.abs(s.gainPct! - 4.17) < 0.05);
  assert.equal(g.find((x) => x.party === 'DC Power')!.gainPct, null);
  assert.equal(gainBand([4, 5]), null);
  const b = gainBand([3, 4, 5, 6, 7])!;
  assert.equal(b.p50, 5);
  assert.equal(b.n, 5);
});
