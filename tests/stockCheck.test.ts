import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarise, type StockCheckRow } from '../src/lib/satya/stockCheck';

const row = (o: Partial<StockCheckRow>): StockCheckRow => ({ group: 'STORE', key: 'k', section: 'ISA50', lengthMm: 6000, pcs: 10, kg: 1000, onOrder: null, location: null, verified: false, pendingOut: false, lastCount: null, since: '2026-12-01', note: null, ...o });

test('stock check: totals over all groups, verified % over countable groups only, 30-day amber, short counts stay in the gap', () => {
  const s = summarise([
    row({ key: 'a', verified: true, lastCount: '2026-12-05' }),
    row({ key: 'b', group: 'ON_ORDER', since: '2026-10-01' }),
    row({ key: 'c', group: 'CUT', verified: true, pendingOut: true, lastCount: '2026-12-06', kg: 500 }),
    row({ key: 'd', group: 'FAB', kg: 2000 }),
    row({ key: 'e', group: 'SCRAP', kg: 300, pcs: 0 }),
    row({ key: 'f', group: 'AT_PARTY', kg: 700, since: '2026-09-01' }),
  ], '2026-12-06');
  assert.equal(s.totalKg, 5500);
  assert.equal(s.physicalKg, 2500);
  assert.equal(s.verifiedKg, 1500);
  assert.equal(s.verifiedPct, 60);
  assert.equal(s.lastCount, '2026-12-06');
  assert.equal(s.staleRows, 1, 'only the old uncounted received lot; party balances are never amber');
  assert.equal(s.gapRows, 2, 'uncounted lot + short cut-piece count waiting for Head Office');
});
