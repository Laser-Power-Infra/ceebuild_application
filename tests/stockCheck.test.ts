import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STEEL_STOCK_FROM_DEFAULT, countFrom, stockFromSetting, summarise, verifiedText, type StockCheckRow } from '../src/lib/satya/stockCheck';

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
  assert.equal(s.checkedRows, 2);
  assert.equal(verifiedText(s).text, '60% verified');
});

test('stock check: no physical check rows = "No physical check yet", never "0% verified"', () => {
  const s = summarise([row({ key: 'a' }), row({ key: 'b', group: 'ON_ORDER' }), row({ key: 'd', group: 'FAB', kg: 2000 })], '2026-12-06', '2026-11-24');
  assert.equal(s.checkedRows, 0);
  assert.deepEqual(verifiedText(s), { text: 'No physical check yet', noCheck: true });
  assert.equal(verifiedText(summarise([row({ key: 'd', group: 'FAB' })], '2026-12-06')).text, 'nothing to count');
});

test('stock check: only counts from the opening-stock date (setting) verify stock', () => {
  const rows = [row({ key: 'a', verified: true, lastCount: '2026-11-20' }), row({ key: 'b', verified: true, lastCount: '2026-11-25' })];
  const s = summarise(rows, '2026-12-06', '2026-11-24');
  assert.equal(s.verifiedKg, 1000, 'the count of 20-11 is before the opening stock');
  assert.equal(s.verifiedPct, 50);
  assert.equal(s.checkedRows, 1);
  assert.equal(s.stockFrom, '2026-11-24');
  assert.equal(summarise(rows, '2026-12-06', null).verifiedPct, 100, 'no date = every count');
  assert.equal(countFrom(true, '2026-11-23', '2026-11-24'), null);
  assert.equal(countFrom(true, '2026-11-24', '2026-11-24'), '2026-11-24');
  assert.equal(countFrom(false, '2026-12-01', '2026-11-24'), null);
  assert.equal(stockFromSetting(' 2026-11-24 '), '2026-11-24');
  assert.equal(stockFromSetting('2026-12-01'), '2026-12-01');
  assert.equal(stockFromSetting('24-11-2026'), STEEL_STOCK_FROM_DEFAULT, 'not yyyy-mm-dd = default');
  assert.equal(stockFromSetting(null), STEEL_STOCK_FROM_DEFAULT);
});
