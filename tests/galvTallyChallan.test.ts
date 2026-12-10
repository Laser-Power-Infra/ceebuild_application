import { test } from 'node:test';
import assert from 'node:assert/strict';
import { challanLabel, isPendingChallanNo, matchGalvTallyChallan, placeholderChallanNo, type GalvMatchOpts, type TallyOutVoucher } from '../src/lib/registers/galvTallyChallan';

const norm = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z]/g, '').replace(/(LIMITED|LTD|PVT|PRIVATE|GALVANIZERS?|GALVANISERS?)/g, '');
const opts = (o: Partial<GalvMatchOpts> = {}): GalvMatchOpts => ({ days: 3, tolPct: 1, sameParty: (a, b) => !!a && !!b && norm(a) === norm(b), taken: new Set(), ...o });
const v = (x: Partial<TallyOutVoucher>): TallyOutVoucher => ({ key: 'JW:g1', source: 'JOBWORK', no: 'JW/101', date: '2026-12-09', party: 'Sinha Galvanizers Pvt Ltd', kg: 10250, ...x });
const lot = { id: 7, date: '2026-12-09', galvaniser: 'Sinha Galvanisers', kg: 10250 };

test('placeholder challan no.', () => {
  assert.equal(placeholderChallanNo(7), 'TP-G7');
  assert.equal(isPendingChallanNo('tp-g7'), true);
  assert.equal(isPendingChallanNo('JW/101'), false);
  assert.match(challanLabel('TP-G7'), /Challan pending – from Tally/);
  assert.equal(challanLabel('JW/101'), 'JW/101');
});

test('one Tally challan of the same galvaniser, date and kg within rule = LINK', () => {
  const m = matchGalvTallyChallan(lot, [v({}), v({ key: 'JW:g2', party: 'Other Galvanisers', kg: 10250 })], opts());
  assert.equal(m.state, 'LINK');
  assert.equal(m.candidates[0].voucher.key, 'JW:g1');
});

test('date outside ±days, kg outside tolerance or no kg = not a candidate', () => {
  assert.equal(matchGalvTallyChallan(lot, [v({ date: '2026-12-14' })], opts()).state, 'NONE');
  assert.equal(matchGalvTallyChallan(lot, [v({ kg: 10500 })], opts()).state, 'NONE');
  assert.equal(matchGalvTallyChallan(lot, [v({ kg: null })], opts()).state, 'NONE');
  assert.equal(matchGalvTallyChallan({ ...lot, kg: null }, [v({})], opts()).state, 'NONE');
  assert.equal(matchGalvTallyChallan(lot, [v({ kg: 10300 })], opts()).state, 'LINK');
});

test('several fits = UNCLEAR (Fix), best first; a voucher linked to another lot is never offered', () => {
  const m = matchGalvTallyChallan(lot, [v({ key: 'JW:a', date: '2026-12-11', kg: 10300 }), v({ key: 'DN:b', source: 'DELIVERY_NOTE', date: '2026-12-09', kg: 10250 })], opts());
  assert.equal(m.state, 'UNCLEAR');
  assert.equal(m.candidates[0].voucher.key, 'DN:b');
  const t = matchGalvTallyChallan(lot, [v({ key: 'JW:a', kg: 10300 }), v({ key: 'DN:b', kg: 10250 })], opts({ taken: new Set(['DN:b']) }));
  assert.equal(t.state, 'LINK');
  assert.equal(t.candidates[0].voucher.key, 'JW:a');
});
