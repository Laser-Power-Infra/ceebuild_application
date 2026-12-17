import test from 'node:test';
import assert from 'node:assert/strict';
import { assignDockets, shares, type MoveDocket } from '../src/lib/accounts/movementMap';

const d = (docket: string, date: string, party: string, kg: number, orders: [number, number][]): MoveDocket => ({ docket, date, partyId: null, party, kg, orders: new Map(orders) });
const bill = (key: string, date: string, kg: number | null, party: string) => ({ key, date, kg, partyOk: (m: { party: string | null }) => m.party === party });

test('movement map: the bill takes the returned docket of its party, shared by kg over the orders in the truck', () => {
  const hit = assignDockets([bill('A', '2026-08-12', 10000, 'DC')], [d('M1', '2026-08-13', 'DC', 9800, [[1, 7350], [2, 2450]]), d('M2', '2026-08-12', 'KMC', 10000, [[3, 10000]])], { days: 5, kgTolPct: 12 }).get('A');
  assert.equal(hit?.docket, 'M1');
  assert.deepEqual(hit?.parts, [{ orderId: 1, share: 0.75 }, { orderId: 2, share: 0.25 }]);
});

test('movement map: a docket serves one bill only, nothing outside the days or the weight tolerance, no qty = no match', () => {
  const docs = [d('M1', '2026-08-12', 'DC', 10000, [[1, 10000]])];
  const r = assignDockets([bill('A', '2026-08-12', 10500, 'DC'), bill('B', '2026-08-12', 10010, 'DC'), bill('C', '2026-08-30', 10000, 'DC'), bill('D', '2026-08-12', null, 'DC')], docs, { days: 5, kgTolPct: 12 });
  assert.deepEqual([...r.keys()], ['B']);
});

test('movement map: unknown orders lower the known share; shares add up to 1', () => {
  const r = assignDockets([bill('A', '2026-08-12', 1000, 'DC')], [d('M1', '2026-08-12', 'DC', 1000, [[1, 500]])], { days: 5, kgTolPct: 12 });
  assert.equal(r.get('A')?.known, 0.5);
  assert.equal(shares([[1, 1], [2, 1], [3, 1]]).reduce((t, x) => t + x.share, 0), 1);
});
