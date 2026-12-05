import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocatePeriods, fyOfMonth, fyTotals, jobHead, managementMonths, orderPnl, purchaseHead, refKey, splitBy, type MgmtIn } from '../src/lib/finance/backwardProfit';

test('refKey strips PO / NO words and punctuation', () => {
  assert.equal(refKey('PO No. LPIL/23-24/0123'), 'LPIL23240123');
  assert.equal(refKey('lpil/23-24/0123'), 'LPIL23240123');
  assert.equal(refKey(null), '');
});

test('heads of purchases and job work', () => {
  assert.equal(purchaseHead('ISA 50x50x5', true), 'STEEL');
  assert.equal(purchaseHead('Zinc ingot', false), 'ZINC_GALV');
  assert.equal(purchaseHead('Welding rod', false), 'CONSUMABLE');
  assert.equal(jobHead('Galvanising', null), 'ZINC_GALV');
  assert.equal(jobHead('Bending', 'clamp'), 'JOB_WORK');
});

test('allocatePeriods: month cost to the lots out that month by kg, carry when no output, rest unallocated', () => {
  const pools = new Map([
    ['2025-04', { STEEL: 1000 }],
    ['2025-05', { LABOUR: 300 }],
    ['2025-06', { CONSUMABLE: 50 }],
  ]);
  const output = new Map([['2025-05', new Map([['A1', 75], ['A2', 25]])]]);
  const r = allocatePeriods(pools, output);
  assert.deepEqual(r.byOrder.get('A1'), { STEEL: 750, LABOUR: 225 });
  assert.deepEqual(r.byOrder.get('A2'), { STEEL: 250, LABOUR: 75 });
  assert.deepEqual(r.carried, [{ from: '2025-04', to: '2025-05', amount: 1000 }]);
  assert.deepEqual(r.unallocated, { CONSUMABLE: 50 });
});

test('splitBy weights, equal when all zero', () => {
  assert.deepEqual([...splitBy(100, new Map([['a', 3], ['b', 1]]))], [['a', 75], ['b', 25]]);
  assert.deepEqual([...splitBy(100, new Map([['a', 0], ['b', 0]]))], [['a', 50], ['b', 50]]);
});

test('orderPnl totals, VA % on cost, direct share', () => {
  const o = orderPnl({ key: 'A1', sales: 1120, direct: { STEEL: 600 }, allocated: { LABOUR: 200, ZINC_GALV: 200 }, overheadKg: 0, outKg: 100 }, null);
  assert.equal(o.totalCost, 1000);
  assert.equal(o.profit, 120);
  assert.equal(o.vaPct, 12);
  assert.equal(o.directPct, 60);
});

const m = (month: string, x: Partial<MgmtIn>): MgmtIn => ({ month, salesRs: 0, scrapRs: 0, scrapKg: 0, steelBuyKg: 0, steelBuyRs: 0, closingKg: null, outKg: 0, zincGalvRs: 0, jobWorkRs: 0, consumableRs: 0, labourRs: 0, ...x });

test('managementMonths: stock movement, material = purchases + stock decrease, EBITDA', () => {
  const r = managementMonths(10000, [
    m('2025-04', { salesRs: 1_000_000, steelBuyKg: 10000, steelBuyRs: 500_000, closingKg: 8000, scrapKg: 500, zincGalvRs: 100_000, labourRs: 50_000, consumableRs: 20_000, outKg: 11000, scrapRs: 10_000 }),
    m('2025-05', { salesRs: 200_000, closingKg: 6000 }),
    m('2025-06', { salesRs: 100_000 }),
  ]);
  const [a, b, c] = r;
  assert.equal(a.consumedKg, 11500);
  assert.equal(a.rate, 50);
  assert.equal(a.stockChangeRs, 100_000);
  assert.equal(a.materialRs, 600_000);
  assert.equal(a.revenueRs, 1_010_000);
  assert.equal(a.ebitdaRs, 1_010_000 - 600_000 - 100_000 - 20_000 - 50_000);
  assert.equal(a.closingRs, 400_000);
  // No purchase in May: last known rate values the stock decrease.
  assert.equal(b.openingKg, 8000);
  assert.equal(b.consumedKg, 2000);
  assert.equal(b.materialRs, 100_000);
  // June stock not loaded: flagged, material = purchases only.
  assert.equal(c.consumedKg, null);
  assert.equal(c.materialRs, 0);
  assert.match(c.flags.join(), /stock not loaded/);
});

test('FY of a month and FY totals', () => {
  assert.equal(fyOfMonth('2025-03'), '2024-25');
  assert.equal(fyOfMonth('2025-04'), '2025-26');
  const t = fyTotals(managementMonths(0, [m('2025-03', { salesRs: 100, closingKg: 0 }), m('2025-04', { salesRs: 200, closingKg: 0 }), m('2025-05', { salesRs: 300, closingKg: 0 })]));
  assert.deepEqual(t.map((x) => [x.fy, x.months, x.salesRs, x.ebitdaRs]), [['2024-25', 1, 100, 100], ['2025-26', 2, 500, 500]]);
});

test('poolTargets: own month with output, else next with output, else null; lotShare by kg', async () => {
  const { poolTargets, lotShare } = await import('../src/lib/finance/backwardProfit');
  const output = new Map([['2025-05', new Map([['A1', 30], ['A2', 10]])]]);
  const t = poolTargets(['2025-04', '2025-05', '2025-06'], output);
  assert.deepEqual([...t].sort(), [['2025-04', '2025-05'], ['2025-05', '2025-05'], ['2025-06', null]]);
  assert.deepEqual(lotShare(output, '2025-05', 'A1'), { kg: 30, total: 40, share: 0.75 });
  assert.equal(lotShare(output, '2025-05', 'A9'), null);
  assert.equal(lotShare(output, null, 'A1'), null);
});

test('order ledger: per-voucher lot shares add up to the allocated pool of the order (carry included)', async () => {
  const { allocatePeriods, poolTargets, lotShare } = await import('../src/lib/finance/backwardProfit');
  const vouchers = [
    { m: '2026-04', head: 'ZINC_GALV' as const, amt: 1000 },
    { m: '2026-05', head: 'CONSUMABLE' as const, amt: 300 }, // no lot out in May -> carried to June
    { m: '2026-06', head: 'LABOUR' as const, amt: 600 },
  ];
  const pools = new Map<string, Record<string, number>>();
  for (const v of vouchers) pools.set(v.m, { ...(pools.get(v.m) ?? {}), [v.head]: (pools.get(v.m)?.[v.head] ?? 0) + v.amt });
  const output = new Map([
    ['2026-04', new Map([['A1', 750], ['A2', 250]])],
    ['2026-06', new Map([['A1', 100], ['A2', 300]])],
  ]);
  const alloc = allocatePeriods(pools, output);
  const t = poolTargets([...pools.keys()], output);
  for (const k of ['A1', 'A2']) {
    const ledger = vouchers.reduce((a, v) => a + v.amt * (lotShare(output, t.get(v.m) ?? null, k)?.share ?? 0), 0);
    const pnl = Object.values(alloc.byOrder.get(k) ?? {}).reduce((a, b) => a + (b ?? 0), 0);
    assert.ok(Math.abs(ledger - pnl) < 0.01, `${k}: ${ledger} vs ${pnl}`);
  }
});
