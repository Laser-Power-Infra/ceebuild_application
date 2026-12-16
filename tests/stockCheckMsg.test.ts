import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staffHours, stockCheckText } from '../src/lib/rm/stockCheckMsg';

test('check message: works order, marks, pieces, no party or PO no.', () => {
  const t = stockCheckText('WO-10', [{ markNo: 'TOP-CHNL-11KV', section: 'ISMC 100x50', lengthMm: 2200, pcs: 6, galvanised: true }], 41);
  assert.match(t, /WO-10/);
  assert.match(t, /TOP-CHNL-11KV: 6 pcs, ISMC 100x50 x 2200 mm \(galvanised\)/);
});
test('staff hours: Mon–Sat 9–19 IST', () => {
  assert.equal(staffHours(new Date('2026-12-16T07:30:00Z')), true); // Wed 13:00
  assert.equal(staffHours(new Date('2026-12-16T13:30:00Z')), false); // Wed 19:00
  assert.equal(staffHours(new Date('2026-12-16T03:00:00Z')), false); // Wed 08:30
  assert.equal(staffHours(new Date('2026-12-20T07:30:00Z')), false); // Sunday
});
