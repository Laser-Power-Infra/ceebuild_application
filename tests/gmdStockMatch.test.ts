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
