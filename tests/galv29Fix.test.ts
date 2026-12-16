import { test } from 'node:test';
import assert from 'node:assert/strict';
import { awaitedChallanNo, isTheMisbookedOut } from '../src/lib/registers/galv29Fix';
const c = { worker: 'SOLITARE METALLIC COMPANY', date: '2026-12-15', lines: [{ markNo: 'A3', pieces: 58 }, { markNo: 'A1', pieces: 13 }, { markNo: 'A2', pieces: 13 }] };
test('only the exact OUT is moved', () => {
  assert.equal(isTheMisbookedOut(c), true);
  assert.equal(isTheMisbookedOut({ ...c, date: '2026-12-14' }), false);
  assert.equal(isTheMisbookedOut({ ...c, worker: 'UNIQUE' }), false);
  assert.equal(isTheMisbookedOut({ ...c, lines: c.lines.slice(1) }), false);
});
test('receipt without challan no.', () => assert.equal(awaitedChallanNo(23, '2026-12-14'), 'AWAITED-IN-23-20261214'));
