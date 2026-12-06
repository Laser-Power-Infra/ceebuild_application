import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientRefOf, defaultTallyDocket, hasOwnSoRef, isOwnSoOnly, poKeyOf } from '../src/lib/finance/tallyHistory';
import { poNoKey } from '../src/lib/orders/poNumber';
import { buildRefIndex, matchSalesVoucher, type SmDoc, type SmOrder, type SmVoucher } from '../src/lib/finance/salesOrderMatch';
import { stepsDone } from '../src/lib/ui/journey';

// Supply history fixes (Puja's fix list 06-12-2026, items 1-5).

test('fix 3: Tally matching uses the same PO key as booking (poNoKey)', () => {
  for (const r of ['PO NO-PF25Y-00267', 'P.O. No. PF25Y-00267', 'PO Number: PF25Y-00267', 'PO # PF25Y-00267', 'pf25y 00267'])
    assert.equal(poKeyOf(r), 'PF25Y00267', r);
  assert.equal(poKeyOf('PO-1234'), poNoKey('PO-1234'));
  assert.equal(poKeyOf('PO-1234'), 'PO1234', 'a bare "PO-" stays part of the number');
});

test('fix 4: our own Tally SO nos. (CB-SO/…) are never a client PO', () => {
  for (const r of ['CB-SO/34/2025-26', 'CB-SO/1/2025-26', 'CB-SO/25-26/117', 'cb so 12', 'CB/SO/3/2023-24']) {
    assert.ok(hasOwnSoRef(r), r);
    assert.ok(isOwnSoOnly(r), r);
    assert.equal(clientRefOf(r), null, r);
  }
  assert.equal(clientRefOf('PF25Y-00267 / CB-SO/5/2025-26'), 'PF25Y-00267');
  assert.equal(isOwnSoOnly('PF25Y-00267 / CB-SO/5/2025-26'), false);
  assert.equal(hasOwnSoRef('PF25Y-00267'), false);
  assert.equal(hasOwnSoRef('JCB SOLAR 123'), false, 'CB inside a word is not our SO');
});

const S = { days: 7, qtyTolPct: 1 };
const orders: SmOrder[] = [
  { id: 1, po: 'AH25Y-00005', refs: ['CB-SO/34/2025-26'], parties: ['Laser Power & Infra Limited'], items: ['GI structure'], open: false, state: 'West Bengal' },
  { id: 2, po: 'BW25Y-00006', refs: [], parties: ['Laser Power & Infra Limited'], items: ['GI structure'], open: false, state: 'West Bengal' },
];
const docs: SmDoc[] = [{ orderId: 2, kind: 'INVOICE', nos: ['CB/101/25-26'], date: '2025-08-01', kg: 1200 }];
const v = (x: Partial<SmVoucher>): SmVoucher => ({ key: 'g', voucherNo: null, date: '2025-08-02', voucherType: 'Sales', party: 'LASER POWER & INFRA LTD', state: 'West Bengal', orderRef: null, dispatchRef: null, items: ['GI STRUCTURE'], kg: null, ...x });

test('fix 4: a CB-SO ref links to the client PO that carries it, never "Create order CB-SO/…"', () => {
  const idx = buildRefIndex(orders, []);
  const a = matchSalesVoucher(v({ orderRef: 'CB-SO/34/2025-26' }), orders, docs, idx, S);
  assert.equal(a.kind, 'AUTO');
  assert.equal(a.orderId, 1, "the order's Tally SO no.");
  const n = matchSalesVoucher(v({ orderRef: 'CB-SO/99/2025-26' }), orders, [], idx, S);
  assert.ok(n.kind === 'NONE' || n.kind === 'SUGGEST', 'never auto-linked'); // fix 7: same-party, same-state POs may be offered on Fix
  assert.equal(n.orderId, null);
  assert.equal(n.ownSo, true);
  assert.equal(n.createRef, null, 'no order named after our SO no.');
  assert.match(n.why, /own Tally SO no/);
  // Our SO no. only: the no-ref rules still apply (voucher no. = app invoice).
  const i = matchSalesVoucher(v({ orderRef: 'CB-SO/99/2025-26', voucherNo: 'CB/101/25-26' }), orders, docs, idx, S);
  assert.equal(i.orderId, 2);
  assert.equal(i.ownSo, true);
  // Our SO no. + a client PO: create is offered under the client PO.
  const m = matchSalesVoucher(v({ orderRef: 'PF25Y-00999 / CB-SO/98/2025-26' }), orders, [], idx, S);
  assert.ok(m.kind === 'NONE' || m.kind === 'SUGGEST', 'never auto-linked');
  assert.equal(m.createRef, 'PF25Y-00999');
});

test('fix 2: Create-from-Tally docket = party docket on or before the PO date, else "No offer – supply history"', () => {
  const dockets = [
    { id: 543, date: '2026-11-30' },
    { id: 300, date: '2025-05-01' },
    { id: 320, date: '2025-06-20' },
  ];
  assert.equal(defaultTallyDocket(dockets, 9, '2025-07-10'), 320, 'latest docket before the PO');
  assert.equal(defaultTallyDocket(dockets, 9, '2025-04-01'), 9, 'PO older than every docket = supply history');
  assert.equal(defaultTallyDocket([{ id: 543, date: '2026-11-30' }], 9, '2025-07-10'), 9, 'never the latest CEE-000543 for a 2025 PO');
  assert.equal(defaultTallyDocket([], 9, null), 9);
  assert.equal(defaultTallyDocket(dockets, null, '2026-12-01'), 543);
});

test('fix 1: a supply-history order is a closed, fully supplied step on the journey', () => {
  assert.equal(stepsDone('Supply history (from Tally)'), 9);
});
