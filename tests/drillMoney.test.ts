import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterHref, filterLine, filterMatches } from '../src/lib/ui/drillFilter';
import { byVoucher, contributionHead, contributionSign, fyLabel, fyOfMonth, isOutFilter, outFigure, outFilterLabel, outRows } from '../src/lib/finance/drillParts';
import { ageing } from '../src/lib/finance/ageing';
import { contribution } from '../src/lib/management/kpis';
import { TILE_INVENTORY } from '../src/lib/ui/tileInventory';

test('filterLine repeats tile + figure + count + filter', () => {
  assert.equal(filterLine({ tile: 'Open (no action yet)', n: 4, noun: ['bill', 'bills'], filter: 'not matched' }), 'Open (no action yet) · 4 bills · not matched');
  assert.equal(filterLine({ tile: 'LC bills open', figure: '₹2.5 L', n: 1, noun: ['bill', 'bills'] }), 'LC bills open · ₹2.5 L · 1 bill');
  assert.equal(filterLine({ tile: 'X', figure: '', n: 0, noun: ['row', 'rows'], filter: null }), 'X · 0 rows');
});

test('filterHref keeps the page, drops empty params, adds the anchor', () => {
  assert.equal(filterHref('/accounts/bill-match', { open: '1', kind: null }, 'bills'), '/accounts/bill-match?open=1#bills');
  assert.equal(filterHref('/accounts/lc-bg?tab=lcs', { f: 'active' }, 'list'), '/accounts/lc-bg?tab=lcs&f=active#list');
  assert.equal(filterHref('/x', {}), '/x');
});

test('filterMatches: counts exact, amounts within the tolerance, no tile = ok', () => {
  assert.equal(filterMatches(3, 3), true);
  assert.equal(filterMatches(3, 2), false);
  assert.equal(filterMatches(100.4, 100, 1), true);
  assert.equal(filterMatches(null, 7), true);
});

test('fyOfMonth / fyLabel', () => {
  assert.equal(fyOfMonth('2026-12'), 2026);
  assert.equal(fyOfMonth('2027-03-31'), 2026);
  assert.equal(fyOfMonth('2026-04-01'), 2026);
  assert.equal(fyLabel(2026), 'FY 2026-27');
});

test('outRows add up to the ageing tile of the same filter', () => {
  const asOf = '2026-12-06';
  const bills = [
    { amount: 100, billDate: '2026-12-01', dueDate: '2027-01-15', overdueDays: 0, bucket: '0-30' as const },
    { amount: 250, billDate: '2026-10-20', dueDate: '2026-12-04', overdueDays: 2, bucket: '31-60' as const },
    { amount: 40, billDate: '2026-08-01', dueDate: '2026-09-15', overdueDays: 82, bucket: '>90' as const },
  ];
  const a = ageing(bills, asOf);
  for (const f of ['total', 'overdue', '0-30', '31-60', '61-90', '>90'] as const) {
    const sum = outRows(bills, f).reduce((s, r) => s + r.amount, 0);
    assert.equal(sum, outFigure(a, f), f);
  }
  assert.equal(isOutFilter('overdue'), true);
  assert.equal(isOutFilter('>90'), true);
  assert.equal(isOutFilter('x'), false);
  assert.match(outFilterLabel('31-60'), /31-60 days/);
});

test('contribution parts: sales + and RM / freight / job work − sum to contribution()', () => {
  assert.equal(contributionHead('RM'), 'RM');
  assert.equal(contributionHead('FREIGHT_OUT'), 'FREIGHT');
  assert.equal(contributionHead('FREIGHT_IN'), 'FREIGHT');
  assert.equal(contributionHead('CONSUMABLE'), null);
  const parts = [
    { part: 'SALES' as const, amt: 1000 },
    { part: 'RM' as const, amt: 600 },
    { part: 'FREIGHT' as const, amt: 50 },
    { part: 'JOBWORK' as const, amt: 120 },
  ];
  const signed = parts.reduce((s, p) => s + contributionSign(p.part) * p.amt, 0);
  assert.equal(signed, contribution(1000, [600, 120, 50]));
});

test('byVoucher groups lines per voucher and sums them', () => {
  const g = byVoucher([{ k: 'a', v: 1 }, { k: 'b', v: 2 }, { k: 'a', v: 3 }], (l) => l.k, (l) => l.v);
  assert.deepEqual(g.map((x) => [x.first.k, x.amount, x.lines]), [['a', 4, 2], ['b', 2, 1]]);
});

test('money / accounts tiles in scope all open a list or filter (except the documented ones)', () => {
  const pages = ['/overview', '/review', '/management', '/accounts', '/money', '/approvals', '/home/pending-inputs', '/accounts/bill-match', '/accounts/jw-orders', '/accounts/sales-map', '/accounts/party-map', '/accounts/lc-bg', '/accounts/mapping', '/accounts/receivables', '/accounts/statutory-checks', '/finance', '/finance/receivables'];
  // Control Tower "Production entries to map" is factory scope (another list), not a money tile.
  const open = TILE_INVENTORY.filter((t) => pages.includes(t.page) && (t.drill === 'none' || t.drill === 'page') && t.tile !== 'Production entries to map').map((t) => `${t.page} ${t.tile}`);
  assert.deepEqual(open, []);
  const va = TILE_INVENTORY.find((t) => t.page === '/home' && t.tile.startsWith('VA vs floor'));
  assert.equal(va?.drill, 'list');
});
