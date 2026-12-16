import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nameWorksOrders, orderName } from '../src/lib/orders/orderNames';

// Office logins read the project and PO no. in place of WO-<id>; Factory / QC logins keep WO-<id> (rule 241).

test('order name = project · PO no.; no PO no. = project only; no project = end client / scheme, else client', () => {
  assert.equal(orderName({ id: 29, poNumber: 'OZ26D08-001', project: 'Badarpur', client: 'Laser Power & Infra Limited' }), 'Badarpur · OZ26D08-001');
  assert.equal(orderName({ id: 29, poNumber: ' ', project: 'Badarpur' }), 'Badarpur');
  assert.equal(orderName({ id: 2, poNumber: '112', endClient: 'UPCL', client: 'Lanarsy' }), 'UPCL · 112');
  assert.equal(orderName({ id: 2, poNumber: '112', client: 'Lanarsy' }), 'Lanarsy · 112');
  assert.equal(orderName({ id: 2 }), null);
  assert.ok(orderName({ id: 3, poNumber: 'P1', project: 'x'.repeat(90) })!.length <= 45 + 5);
});

test('every WO-<id> in a text is named; unknown ids and longer references stay', () => {
  const names = { 2: 'Rishikesh · 112', 29: 'Badarpur · OZ26D08-001' };
  assert.equal(nameWorksOrders('WO-2', names), 'Rishikesh · 112');
  assert.equal(nameWorksOrders('1870 × 2 [WO-29 SC-1] → Punch', names), '1870 × 2 [Badarpur · OZ26D08-001 SC-1] → Punch');
  assert.equal(nameWorksOrders('WO-31 · rework of WO-29', names), 'WO-31 · rework of Badarpur · OZ26D08-001');
  for (const s of ['WO-290', 'KESCO/WO-29', 'WO-29-1', 'WO-29/A', 'J-29-1', 'WO-']) assert.equal(nameWorksOrders(s, names), s);
});

test('names are sent to office logins only, never to a Factory / QC login or the admin\'s factory preview', () => {
  const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');
  assert.match(read('src/lib/orders/orderNamesServer.ts'), /if \(!role \|\| isFactoryLogin\(role\)\) return null;/);
  assert.match(read('src/app/(ops)/layout.tsx'), /orderNamesFor\(user\?\.role\)/);
  assert.match(read('src/app/(ops)/layout.tsx'), /orderNames=\{/);
});
