import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aliasKeysToSave, buildRefIndex, isScrapSale, matchSalesVoucher, orderRefKeys, pendingOrderPairs, type SmDoc, type SmOrder, type SmVoucher } from '../src/lib/finance/salesOrderMatch';

const S = { days: 7, qtyTolPct: 1 };
const orders: SmOrder[] = [
  { id: 1, po: 'O225Y-00062', refs: ['CB-SO/25-26/117'], parties: ['Laser Power & Infra Limited'], items: ['GI Fabricated structure DTR'], open: true, state: 'Odisha' },
  { id: 2, po: '42008150', refs: [], parties: ['LCC Projects Pvt Ltd'], items: ['GI Fabricated Structures', 'GI Pipe 50NB'], open: true, state: 'Bihar' },
  { id: 3, po: 'NC26Y-00008', refs: [], parties: ['Laser Power & Infra Ltd.'], items: ['Stay rod set'], open: true, state: 'Assam' },
];
const docs: SmDoc[] = [
  { orderId: 2, kind: 'INVOICE', nos: ['CB/26-27/045'], date: '2026-10-20', kg: 5000 },
  { orderId: 3, kind: 'DISPATCH', nos: ['INV-77', 'LR 9981', 'EWB 1234567'], date: '2026-11-02', kg: 2400 },
  { orderId: 1, kind: 'DISPATCH', nos: ['INV-80'], date: '2026-11-05', kg: 1800 },
];
const v = (x: Partial<SmVoucher>): SmVoucher => ({ key: 'g', voucherNo: null, date: '2026-11-03', voucherType: 'Sales', party: 'LASER POWER & INFRA LTD', state: 'ODISHA', orderRef: null, dispatchRef: null, items: ['GI STRUCTURE'], kg: null, ...x });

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
  const al = matchSalesVoucher(v({ party: 'LCC PROJECTS PVT LTD', state: 'Bihar', orderRef: 'LCC CHELLIGARA' }), orders, docs, idx, S);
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
  // 3 % off – not the same kg: never auto-linked; the same-party, same-state order is offered on Fix (fix list 7).
  const n = matchSalesVoucher(v({ kg: 1860, date: '2026-11-08' }), orders, docs, idx, S);
  assert.equal(n.kind, 'SUGGEST');
  assert.deepEqual(n.candidates.map((c) => [c.orderId, c.rule]), [[1, 'PARTY_ITEM']]);
  // Same party + kg but another state: never the Odisha order – only the Assam order of the party, as a check.
  const as = matchSalesVoucher(v({ kg: 1805, date: '2026-11-08', state: 'Assam' }), orders, docs, idx, S);
  assert.notEqual(as.kind, 'AUTO');
  assert.deepEqual(as.candidates.map((c) => c.orderId), [3]);
  // State unknown: never auto; the party's orders are offered with a lower score.
  const un = matchSalesVoucher(v({ kg: 1805, date: '2026-11-08', state: null }), orders, docs, idx, S);
  assert.notEqual(un.kind, 'AUTO');
  assert.ok(un.candidates.length && un.candidates.every((c) => c.rule === 'PARTY_ITEM' && /state not known/.test(c.why)));
  // "–" in Tally = no order ref: party + kg applies.
  assert.equal(matchSalesVoucher(v({ kg: 1805, date: '2026-11-08', orderRef: '–' }), orders, docs, idx, S).orderId, 1);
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
  // Puja 06-12-2026: a ref with no such order = create it from Tally; the same-party order is only a check candidate.
  assert.notEqual(b.kind, 'AUTO');
  assert.deepEqual(b.candidates.map((c) => [c.orderId, c.rule]), [[11, 'PARTY_ITEM']]);
  assert.ok(b.candidates[0].score <= 0.45);
  assert.equal(b.createRef, 'OZ26826-001');
  assert.equal(clearBest(b.candidates), null);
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

test('order ref rule (Puja 06-12-2026): ref links only to its PO; never a party / kg guess; wrong saved ref flagged', async () => {
  const { hasOrderRef } = await import('../src/lib/finance/salesOrderMatch');
  assert.equal(hasOrderRef('–'), false);
  assert.equal(hasOrderRef(' - '), false);
  assert.equal(hasOrderRef('NA'), false);
  assert.equal(hasOrderRef('O225Y-00062'), true);
  const idx = buildRefIndex(orders, []);
  // A ref with no app order: never linked by party + kg; the same-party, same-state order is a check candidate only.
  const r = matchSalesVoucher(v({ orderRef: 'ZZ99Y-01234', kg: 1805, date: '2026-11-08' }), orders, docs, idx, S);
  assert.notEqual(r.kind, 'AUTO');
  assert.deepEqual(r.candidates.map((c) => [c.orderId, c.rule]), [[1, 'PARTY_ITEM']]);
  assert.ok(r.createRef);
  const { clearBest } = await import('../src/lib/finance/salesOrderMatch');
  assert.equal(clearBest(r.candidates), null);
  // Ref saved on an order of another party: not followed, flagged; that order is never a candidate.
  const bad = buildRefIndex(orders, [{ key: 'LCCCHELLIGARA', orderId: 2 }]);
  const f = matchSalesVoucher(v({ orderRef: 'LCC CHELLIGARA' }), orders, docs, bad, S);
  assert.notEqual(f.kind, 'AUTO');
  assert.ok(!f.candidates.some((c) => c.orderId === 2));
  assert.equal(f.aliasFlags?.[0].orderId, 2);
  assert.match(f.aliasFlags![0].why, /another party/);
  // Admin confirmed the saved ref: followed again.
  assert.equal(matchSalesVoucher(v({ orderRef: 'LCC CHELLIGARA' }), orders, docs, bad, S, new Set(['LCCCHELLIGARA'])).orderId, 2);
  // Saved ref whose PO no. belongs to another order: the PO wins, the saved ref is flagged.
  const clash = buildRefIndex(orders, [{ key: 'O225Y00062', orderId: 3 }]);
  const c = matchSalesVoucher(v({ orderRef: 'O225Y-00062' }), orders, docs, clash, S);
  assert.equal(c.orderId, 1);
  assert.equal(c.aliasFlags?.[0].orderId, 3);
});

test('fix list 7: same-party, same-state POs always offered (scored), never a later PO / other state / other party', async () => {
  const { clearBest, partyStateCandidates } = await import('../src/lib/finance/salesOrderMatch');
  const os: SmOrder[] = [
    { id: 21, po: 'AA25Y-00001', refs: [], parties: ['Laser Power & Infra Limited'], items: ['GI Fabricated structure DTR'], open: true, state: 'Odisha', poDate: '2026-05-01' },
    { id: 22, po: 'AA25Y-00002', refs: [], parties: ['Laser Power & Infra Limited'], items: ['Stay rod set'], open: false, state: 'Odisha', poDate: '2026-06-01' },
    { id: 23, po: 'AA25Y-00003', refs: [], parties: ['Laser Power & Infra Limited'], items: ['GI structure'], open: true, state: 'Odisha', poDate: '2026-12-01' },
    { id: 24, po: 'AA25Y-00004', refs: [], parties: ['Laser Power & Infra Limited'], items: ['GI structure'], open: true, state: 'Assam', poDate: '2026-05-01' },
    { id: 25, po: 'AA25Y-00005', refs: [], parties: ['LCC Projects'], items: ['GI structure'], open: true, state: 'Odisha', poDate: '2026-05-01' },
  ];
  const c = partyStateCandidates(v({ items: ['GI Fabricated structure DTR'] }), os, new Set(), 0.75);
  // 23 = PO after the invoice, 24 = other state, 25 = other party: never offered.
  assert.deepEqual(c.map((x) => x.orderId), [21, 22]);
  assert.ok(c[0].score > c[1].score && c[0].score <= 0.75);
  // Party candidates never make a one-tap "Link best" and never hide a rule's single candidate.
  assert.equal(clearBest(c), null);
  const withRule = [{ orderId: 9, rule: 'PARTY_QTY_DATE' as const, score: 0.8, why: '' }, ...c];
  assert.equal(clearBest(withRule)?.orderId, 9);
});

test('fix list 6: a link lost without an Undo is put back; an Undo is never reversed', async () => {
  const { linksToRestore, parseSalesLinkLog, linkedByHand } = await import('../src/lib/finance/salesLinkRestore');
  const po = (p: string) => ({ 'A-1': 1, 'B-2': 2 })[p] ?? null;
  const logs = [
    { id: 1, recordId: 100, fieldName: 'tl_sales.order', newValue: JSON.stringify({ orderId: 1, by: 'Asmita' }), userName: 'Asmita' },
    { id: 2, recordId: 200, fieldName: 'tl_sales.order', newValue: JSON.stringify({ orderId: 2, by: 'Auto – x' }), userName: 'n8n' },
    { id: 3, recordId: 200, fieldName: 'tl_sales.order', newValue: 'UNDONE – voucher open again', userName: 'Puja' },
    { id: 4, recordId: 300, fieldName: 'tl_sales.order', newValue: JSON.stringify({ orderId: 1, split: [{ po: 'A-1', share: 0.6 }, { po: 'B-2', share: 0.4 }], by: 'FIFO' }), userName: 'Puja' },
    { id: 5, recordId: 401, fieldName: 'tl_sales.tag', newValue: JSON.stringify([{ orderId: 2, share: 1 }]), userName: 'Tanmoy' },
    { id: 6, recordId: 500, fieldName: 'tl_sales.order', newValue: JSON.stringify({ orderId: 99, by: 'x' }), userName: 'x' },
  ];
  const vs = [
    { key: 'a', ids: ['100', '101'], linked: false, noOrder: false },
    { key: 'b', ids: ['200'], linked: false, noOrder: false },
    { key: 'c', ids: ['300'], linked: false, noOrder: false },
    { key: 'd', ids: ['400', '401'], linked: false, noOrder: false },
    { key: 'e', ids: ['500'], linked: false, noOrder: false },
    { key: 'f', ids: ['600'], linked: true, noOrder: false },
  ];
  const r = linksToRestore(logs, vs, (id) => id === 1 || id === 2, po);
  assert.deepEqual(
    r.map((x) => [x.key, x.rowIds, x.parts.map((p) => [p.orderId, p.share]), x.by]),
    [
      ['a', ['100', '101'], [[1, 1]], 'Asmita'],
      ['c', ['300'], [[1, 0.6], [2, 0.4]], 'FIFO'],
      ['d', ['401'], [[2, 1]], 'Tanmoy'],
    ],
  );
  // Already linked again / marked no order: nothing to do (idempotent).
  assert.equal(linksToRestore(logs, vs.map((x) => ({ ...x, linked: true })), () => true, po).length, 0);
  assert.equal(parseSalesLinkLog({ id: 9, recordId: 1, fieldName: 'tl_sales.order', newValue: 'not json', userName: null }, po), null);
  assert.equal(linkedByHand('Asmita'), true);
  assert.equal(linkedByHand('Auto – Tally order ref'), false);
  assert.equal(linkedByHand('Rule – Order ref = PO'), false);
});
