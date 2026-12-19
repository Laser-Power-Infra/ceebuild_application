import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isObndPoFile } from '../src/lib/orders/directDispatch';

test('OBND PO copy of the order itself = direct dispatch; OBND copy of another PO is not', () => {
  assert.ok(isObndPoFile('PO Ceebuild OBND O226Y-00051.PDF', 'O226Y-00051'));
  assert.ok(!isObndPoFile('PO Ceebuild OBND O226Y-00051.PDF', 'NC26Y-00008'));
  assert.ok(!isObndPoFile('PO Ceebuild1 NC26Y-00008.PDF', 'NC26Y-00008'));
  assert.ok(!isObndPoFile('BONDED O226Y-00051.pdf', 'O226Y-00051'));
});
