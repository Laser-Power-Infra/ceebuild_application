import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aliasKeysToSave, buildRefIndex, isScrapSale, matchSalesVoucher, orderRefKeys, pendingOrderPairs, type SmDoc, type SmOrder, type SmVoucher } from '../src/lib/finance/salesOrderMatch';

const S = { days: 7, qtyTolPct: 1 };
const orders: SmOrder[] = [
  { id: 1, po: 'O225Y-00062', refs: ['CB-SO/25-26/117'], parties: ['Laser Power & Infra Limited'], items: ['GI Fabricated structure DTR'], open: true },
  { id: 2, po: '42008150', refs: [], parties: ['LCC Projects Pvt Ltd'], items: ['GI Fabricated Structures', 'GI Pipe 50NB'], open: true },
  { id: 3, po: 'NC26Y-00008', refs: [], parties: ['Laser Power & Infra Ltd.'], items: ['Stay rod set'], open: true },
];
const docs: SmDoc[] = [
  { orderId: 2, kind: 'INVOICE', nos: ['CB/26-27/045'], date: '2026-10-20', kg: 5000 },
  { orderId: 3, kind: 'DISPATCH', nos: ['INV-77', 'LR 9981', 'EWB 1234567'], date: '2026-11-02', kg: 2400 },
  { orderId: 1, kind: 'DISPATCH', nos: ['INV-80'], date: '2026-11-05', kg: 1800 },
];
const v = (x: Partial<SmVoucher>): SmVoucher => ({ key: 'g', voucherNo: null, date: '2026-11-03', voucherType: 'Sales', party: 'LASER POWER & INFRA LTD', orderRef: null, dispatchRef: null, items: ['GI STRUCTURE'], kg: null, ...x });

test('order ref keys drop prefixes and pick PO tokens', () => {
  assert.deepEqual(orderRefKeys('PO No. O225Y-00062'), ['O225Y00062']);
  assert.ok(orderRefKeys('CB-SO/25-26/117').includes('2526117'));
  const k = orderRefKeys('BE25Y-00013@O225Y-00062');
  assert.ok(k.includes('BE25Y00013') && k.includes('O225Y00062'));
  assert.ok(orderRefKeys('PO 42008150 dt 01.10.2026').includes('42008150'));
  assert.deepEqual(orderRefKeys(''), []);
});

test('order ref / Tally SO no. / alias auto-link', () => {
  const idx = buildRefIndex(orders, [{ key: 'LCCCHELLIGARA', orderId: 2 }]);
  const a = matchSalesVoucher(v({ orderRef: 'PO NO O225Y-00062' }), orders, docs, idx, S);
  assert.equal(a.kind, 'AUTO');
  assert.equal(a.orderId, 1);
  assert.equal(a.rule, 'ORDER_REF');
  assert.equal(matchSalesVoucher(v({ orderRef: 'CB-SO/25-26/117' }), orders, docs, idx, S).orderId, 1);
  const al = matchSalesVoucher(v({ party: 'LCC PROJECTS PVT LTD', orderRef: 'LCC CHELLIGARA' }), orders, docs, idx, S);
  assert.equal(al.rule, 'ALIAS');
  assert.equal(al.orderId, 2);
});

test('invoice no. / dispatch ref / party + kg + date', () => {
  const idx = buildRefIndex(orders, []);
  const i = matchSalesVoucher(v({ party: 'LCC Projects Private Limited', voucherNo: 'CB/045/26-27', date: '2026-10-21' }), orders, docs, idx, S);
  assert.equal(i.rule, 'INVOICE_NO');
  assert.equal(i.orderId, 2);
  const d = matchSalesVoucher(v({ dispatchRef: 'LR-9981' }), orders, docs, idx, S);
  assert.equal(d.rule, 'DISPATCH_REF');
  assert.equal(d.orderId, 3);
  const q = matchSalesVoucher(v({ kg: 1805, date: '2026-11-08' }), orders, docs, idx, S);
  assert.equal(q.kind, 'AUTO');
  assert.equal(q.rule, 'PARTY_QTY_DATE');
  assert.equal(q.orderId, 1);
  // 3 % off – not the same kg: only party suggestions
  const n = matchSalesVoucher(v({ kg: 1860, date: '2026-11-08' }), orders, docs, idx, S);
  assert.equal(n.kind, 'SUGGEST');
  assert.deepEqual(n.candidates.map((c) => c.orderId).sort(), [1, 3]);
});

test('a ref of another party never auto-links', () => {
  const idx = buildRefIndex(orders, []);
  const r = matchSalesVoucher(v({ party: 'Some Other Buyer', orderRef: '42008150' }), orders, docs, idx, S);
  assert.equal(r.kind, 'SUGGEST');
  assert.equal(r.candidates[0].orderId, 2);
});

test('scrap = no order; unknown party = none', () => {
  const idx = buildRefIndex(orders, []);
  assert.equal(isScrapSale({ items: ['MS SCRAP', 'Melting scrap'], voucherType: 'Sales' }), true);
  assert.equal(isScrapSale({ items: ['MS SCRAP', 'GI Structure'], voucherType: 'Sales' }), false);
  assert.equal(matchSalesVoucher(v({ items: ['MS Scrap'] }), orders, docs, idx, S).kind, 'NO_ORDER');
  assert.equal(matchSalesVoucher(v({ party: 'Unknown Buyer' }), orders, docs, idx, S).kind, 'NONE');
});

test('alias keys never take another order ref', () => {
  const idx = buildRefIndex(orders, [{ key: 'X1234', orderId: 3 }]);
  assert.deepEqual(aliasKeysToSave('LCC CHELLIGARA', 2, idx), ['LCCCHELLIGARA']);
  assert.deepEqual(aliasKeysToSave('O225Y-00062', 2, idx), []);
  assert.deepEqual(aliasKeysToSave('X1234', 2, idx), []);
});

test('reverse pairs: pending orders with unmapped Tally sales of the party', () => {
  const p = pendingOrderPairs(
    [
      { orderId: 1, po: 'O225Y-00062', balanceKg: 3000, parties: ['Laser Power & Infra Limited'] },
      { orderId: 2, po: '42008150', balanceKg: 0, parties: ['LCC Projects'] },
    ],
    [
      { key: 'a', party: 'LASER POWER & INFRA LTD', kg: 1000, date: '2026-11-01', candidates: [] },
      { key: 'b', party: 'X', kg: 500, date: '2026-11-02', candidates: [1] },
      { key: 'c', party: 'LCC Projects', kg: 500, date: '2026-11-02', candidates: [2] },
    ],
  );
  assert.equal(p.length, 1);
  assert.deepEqual(p[0].vouchers.map((x) => x.key), ['b', 'a']);
  assert.equal(p[0].tallyKg, 1500);
});

test('exact Tally ref first: OZ26826-001 / -002 before -003; only -003 = check + "Create order -001"', async () => {
  const { refParts, clearBest, fifoSplit } = await import('../src/lib/finance/salesOrderMatch');
  const os: SmOrder[] = [
    { id: 11, po: 'OZ26826-003', refs: [], parties: ['Universal MEP'], items: ['HDG structure'], open: true },
    { id: 12, po: 'OZ26826-001', refs: [], parties: ['Universal MEP'], items: ['HDG structure'], open: true },
    { id: 13, po: 'OZ26826-002', refs: [], parties: ['Universal MEP'], items: ['HDG structure'], open: true },
  ];
  const idx = buildRefIndex(os, []);
  const a = matchSalesVoucher(v({ party: 'UNIVERSAL MEP', orderRef: 'OZ26826-001' }), os, [], idx, S);
  assert.equal(a.orderId, 12);
  assert.equal(matchSalesVoucher(v({ party: 'UNIVERSAL MEP', orderRef: 'OZ26826-002' }), os, [], idx, S).orderId, 13);
  const only3 = [os[0]];
  const b = matchSalesVoucher(v({ party: 'UNIVERSAL MEP', orderRef: 'OZ26826-001' }), only3, [], buildRefIndex(only3, []), S);
  assert.equal(b.kind, 'SUGGEST');
  assert.equal(b.candidates[0].rule, 'REF_SIBLING');
  assert.equal(b.createRef, 'OZ26826-001');
  assert.equal(clearBest(b.candidates), null, 'another suffix is never one-tap');
  assert.deepEqual(refParts('PO No. OZ26826/1'), { ref: 'OZ26826-1', base: 'OZ26826', suffix: '001' });
  assert.equal(refParts('42008150'), null);

  // Laser old data: first order of the same state first, the rest on the next; other states never mixed.
  const f = fifoSplit(5000, [
    { orderId: 2, poDate: '2025-06-01', balanceKg: 4000, state: 'Odisha' },
    { orderId: 1, poDate: '2025-04-01', balanceKg: 3000, state: 'ODISHA' },
  ]);
  assert.deepEqual(f?.parts.map((p) => [p.orderId, Math.round(p.kg)]), [[1, 3000], [2, 2000]]);
  assert.match(f!.note, /Assumed – first order executed first/);
  assert.equal(fifoSplit(1000, [{ orderId: 1, poDate: '2025-01-01', balanceKg: 500, state: 'Odisha' }, { orderId: 2, poDate: '2025-02-01', balanceKg: 500, state: 'Assam' }]), null);
});
