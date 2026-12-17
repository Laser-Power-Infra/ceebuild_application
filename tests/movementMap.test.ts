import test from 'node:test';
import assert from 'node:assert/strict';
import { assignDockets, billKey, receiptOf, receiptsByBill, shares, type MoveDocket } from '../src/lib/accounts/movementMap';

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

test('AD Report receipt: bill no. spelling, lines of one bill added, own challans left out, year repeat kept apart', () => {
  assert.equal(billKey('DC/SW/101/2026-27'), billKey('DC-SW-0101/26-27'));
  assert.equal(billKey('DC/SW/101'), 'DCSW101');
  assert.equal(billKey('571/26-27'), '571');
  assert.equal(billKey('CH - 223/2024-25'), 'CH223');
  const m = receiptsByBill([
    { billNo: 'JW/31/2026-27', party: 'Sinha', date: '2026-06-02', kg: 1000, note: null },
    { billNo: 'JW/31/26-27', party: 'SINHA', date: '2026-06-03', kg: 500, note: 'KGN' },
    { billNo: 'CB/CHALLAN/5', party: 'Sinha', date: '2026-06-03', kg: 500, note: null },
    { billNo: '572', party: 'Solitare', date: '2025-07-01', kg: 900, note: null },
    { billNo: '572', party: 'Solitare', date: '2026-07-01', kg: 1692, note: null },
  ]);
  assert.deepEqual(m.get(billKey('JW/31/26-27')), [{ party: 'Sinha', date: '2026-06-02', kg: 1500, note: 'KGN' }]);
  assert.equal(m.get('572')?.length, 2);
  assert.equal(receiptOf(m.get('572'), '2026-07-09', (p) => p === 'Solitare', 60)?.kg, 1692);
  assert.equal(receiptOf(m.get('572'), '2026-07-09', (p) => p === 'Sinha', 60), null);
  assert.equal([...m.keys()].some((k) => k.startsWith('CB')), false);
});
