import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stockRowMatches, stockSearchWords } from '../src/lib/gmd/stockMatch';

test('bolt set words: kind + M size + length', () => {
  assert.deepEqual(stockSearchWords('M10×35 bolt Gr 4.6 + hex nut + lock nut + flat washer, HDG [set]'), ['BOLT', 'M10', '35']);
  assert.deepEqual(stockSearchWords('M6×20 SS bolt + nyloc nut + washer (latch fixing) [no]'), ['BOLT', 'M6', '20', 'SS']);
});
test('mesh words', () => {
  assert.deepEqual(stockSearchWords('Chain-link mesh 10 SWG (3.25 mm) GI, 50×50, roll 2400 high'), ['MESH', '50X50']);
});
test('no kind word = no search', () => {
  assert.deepEqual(stockSearchWords('Danger board 200x150'), []);
});
test('row match needs every word, numbers as whole numbers', () => {
  assert.equal(stockRowMatches('HEX BOLT M10 X 35 HDG', ['BOLT', 'M10', '35']), true);
  assert.equal(stockRowMatches('HEX BOLT M10 X 350 HDG', ['BOLT', 'M10', '35']), false);
  assert.equal(stockRowMatches('HEX BOLT M12 X 35', ['BOLT', 'M10', '35']), false);
  assert.equal(stockRowMatches('GI CHAIN LINK MESH 50 x 50', ['MESH', '50X50']), true);
});

// ---- rule 296: mapping first, one item = certain, several = Fix list, link states ----
import { GMD_NOT_LINKED, GMD_NOT_REACHABLE, gmdDecide, gmdItemKey, gmdNote, isSquareWasher, type GmdRow } from '../src/lib/gmd/stockMatch';

const row = (erpCode: string | null, text: string, availableQty: number, valveQty = 0, unit: string | null = 'NOS'): GmdRow => ({ erpCode, text, unit, availableQty, valveQty });
const STOCK: GmdRow[] = [
  row('BLT-M10-35', 'HEX BOLT M10 X 35 HDG', 400, 100),
  row('BLT-M10-35', 'HEX BOLT M10 X 35 HDG', 50), // same item, other location
  row('BLT-M6-20-SS', 'SS BOLT M6 X 20 A2-70', 30),
  row('BLT-M6-20-SS4', 'SS316 BOLT M6 X 20 A4-80', 12),
  row('BLT-M12-50', 'HEX BOLT M12 X 50', 9),
];
const at = Date.UTC(2026, 11, 21, 6, 0);
const M10 = 'M10×35 bolt Gr 4.6 + hex nut + lock nut + flat washer, HDG [set]';
const M6 = 'M6×20 SS bolt + nyloc nut + washer (latch fixing) [no]';
const MESH = 'Chain-link mesh 10 SWG (3.25 mm) GI, 50×50, roll 2400 high';

test('one GMD item fits = match, locations summed, qty free of valve bookings', () => {
  const d = gmdDecide(M10, STOCK);
  assert.equal(d?.status, 'MATCH');
  if (d?.status !== 'MATCH') return;
  assert.deepEqual([d.basis, d.item.erpCode, d.item.availableQty, d.item.valveQty, d.item.freeQty], ['One item fits', 'BLT-M10-35', 450, 100, 350]);
  assert.equal(gmdNote(M10, { rows: STOCK, at })?.text, 'GMD stock: 350 NOS free (stock 450 − valves 100) · BLT-M10-35 · HEX BOLT M10 X 35 HDG');
});
test('several GMD items fit = to confirm, never picked', () => {
  const d = gmdDecide(M6, STOCK);
  assert.equal(d?.status, 'UNSURE');
  assert.equal(d?.status === 'UNSURE' && d.candidates.length, 2);
  const n = gmdNote(M6, { rows: STOCK, at });
  assert.equal(n?.unsure, true);
  assert.doesNotMatch(n!.text, /BLT-/);
});
test('saved ERP code wins over the description match', () => {
  const d = gmdDecide(M6, STOCK, 'blt-m6-20-ss4');
  assert.deepEqual(d?.status === 'MATCH' && [d.basis, d.item.erpCode, d.item.freeQty], ['Mapped', 'BLT-M6-20-SS4', 12]);
  assert.equal(gmdDecide(M6, STOCK, 'GONE-1')?.status, 'NONE'); // mapped code out of stock
  assert.equal(gmdDecide(M10, STOCK, '')?.status, 'NONE'); // confirmed not a GMD item
});
test('nothing fits / no kind word = Not in GMD stock, with the read time', () => {
  assert.deepEqual(gmdNote(MESH, { rows: STOCK, at }), { text: 'Not in GMD stock', tone: 'none', asOf: '2026-12-21T06:00:00.000Z' });
  assert.equal(gmdNote('Danger board 200x150', { rows: STOCK, at })?.text, 'Not in GMD stock');
});
test('not linked / not reachable are said as such, never "Not in GMD stock"', () => {
  assert.deepEqual(gmdNote(M10, GMD_NOT_LINKED), { text: 'GMD stock not linked', tone: 'off' });
  assert.deepEqual(gmdNote(M10, GMD_NOT_REACHABLE), { text: 'GMD stock not reachable', tone: 'off' });
});
test('square washers (made in-house) are never looked up', () => {
  assert.equal(isSquareWasher('Square washer 50x50x5'), true);
  assert.equal(isSquareWasher('SQ. washer 65x5'), true);
  assert.equal(isSquareWasher('M10 bolt + flat washer'), false);
  assert.equal(gmdNote('Square washer 50x50x5', { rows: STOCK, at }), null);
  assert.equal(gmdDecide('Square washer 50x50x5', STOCK), null);
});
test('item key ignores spacing, case and × / x', () => {
  assert.equal(gmdItemKey('M10×35 bolt'), gmdItemKey('m10 x 35  BOLT'));
});
test('words match as whole words only (valve stock: CLASS, BOLTED, M100)', () => {
  assert.equal(stockRowMatches('BOLTED BONNET GATE VALVE M10 X 35', ['BOLT', 'M10', '35']), false);
  assert.equal(stockRowMatches('HEX BOLT M100 X 35', ['BOLT', 'M10', '35']), false);
  assert.equal(stockRowMatches('HEX BOLT M6 X 20 CLASS 8.8', ['BOLT', 'M6', '20', 'SS']), false);
  assert.equal(stockRowMatches('HEX BOLTS M6X20 SS304', ['BOLT', 'M6', '20', 'SS']), true);
});
test('square washer named only by its in-house size', () => {
  assert.equal(isSquareWasher('Washer 50×50×5 HDG'), true);
  assert.equal(isSquareWasher('Plain washer M10'), false);
});
test('a match without any size is never certain (KESCo: SS split pin Ø4 × 32 (hinge pins))', () => {
  const d = gmdDecide('SS split pin Ø4 × 32 (hinge pins) [no]', [row('HNG-1', 'SWING CHECK HINGE PIN SS410', 6)]);
  assert.equal(d?.status, 'UNSURE');
});
