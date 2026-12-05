import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitReceivables } from '../src/lib/finance/receivableSplit';

test('each ledger on its own line, group companies apart, overdue first', () => {
  const s = splitReceivables(
    [
      { client: 'LASER POWER & INFRA LIMITED (ASSAM)', amount: 2000000, overdue: 2000000, bills: 4 },
      { client: 'LASER POWER & INFRA PVT. LTD. (BIHAR)', amount: 500000, overdue: 100000, bills: 2 },
      { client: 'KESCo', amount: 900000, overdue: 0, bills: 1 },
      { client: 'Arati Trading', amount: 960, overdue: 960, bills: 1 },
    ],
    (p) => /laser/i.test(p),
  );
  assert.deepEqual(s.group.map((r) => r.party), ['LASER POWER & INFRA LIMITED (ASSAM)', 'LASER POWER & INFRA PVT. LTD. (BIHAR)']);
  assert.deepEqual(s.customers.map((r) => r.party), ['Arati Trading', 'KESCo']);
  assert.deepEqual(s.groupTotal, { amount: 2500000, overdue: 2100000 });
  assert.deepEqual(s.customerTotal, { amount: 900960, overdue: 960 });
});
