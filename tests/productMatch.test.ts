import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productWords, sameProduct, unitFamily } from '../src/lib/costing/productMatch';

test('CEE-000542 DTR fencing = CEE-000538 item (codes, refs ignored)', () => {
  const a = '(MCS040056) -GOAT PROOF SECURITY GI FENCING FOR DTR';
  const b = 'Goat proof security GI fencing for DTR (BOM CPL0000108, drg RDSS/ASSAM/22) – POs OZ26826-001/002/003';
  assert.deepEqual([...productWords(a)].sort(), ['DTR', 'FENCING', 'GI', 'GOAT', 'PROOF', 'SECURITY']);
  assert.equal(sameProduct(a, b), true);
});

test('different products / sizes do not match', () => {
  assert.equal(sameProduct('Sl 7.08 – DTR fencing Type A, chain-link', '(MCS040056) -GOAT PROOF SECURITY GI FENCING FOR DTR'), false);
  assert.equal(sameProduct('GI Flat 50x6 mm Riser', 'GI Flat 65X12 mm Riser'), false);
  assert.equal(sameProduct('GI Flat', 'GI Flat'), false); // too few words
});

test('unit family', () => {
  assert.equal(unitFamily('SETS'), 'SET');
  assert.equal(unitFamily('Set'), 'SET');
  assert.equal(unitFamily('Nos.'), 'NO');
});
