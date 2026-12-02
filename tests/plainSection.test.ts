import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainSectionOf } from '../src/lib/costing/plainSection';

test('plainSectionOf: plain sections sold by length / weight (CEE-000541, CEE-000531)', () => {
  assert.equal(plainSectionOf('GI Flat 65X12 mm', 'RM')?.key, 'FLAT65X12');
  assert.equal(plainSectionOf('GI Flat 50x6 mm Riser', 'RM')?.key, 'FLAT50X6');
  assert.equal(plainSectionOf('GI Flat 25 X 6 mm for Riser', 'RM')?.key, 'FLAT25X6');
  assert.equal(plainSectionOf('MS FLAT SIZE 50 MM x 10 MM (2" X 3/8")', 'KG')?.key, 'FLAT50X10');
  assert.equal(plainSectionOf('MS ANGLE ISA 50x50x6', 'KG')?.key, 'ISA50X50X6');
  assert.equal(plainSectionOf('MS CHANNEL ISMC 100x50', 'KG')?.key, 'ISMC100X50');
});

test('plainSectionOf: fabricated items and per-set / per-no units are not plain supply', () => {
  assert.equal(plainSectionOf('Flat 50x6 clamp', 'KG'), null);
  assert.equal(plainSectionOf('ISMC 100 cross arm', 'KG'), null);
  assert.equal(plainSectionOf('GI Flat 65x12', 'SET'), null);
  assert.equal(plainSectionOf('GI Flat 65x12', 'NOS'), null);
  assert.equal(plainSectionOf('Fabricated Structures', 'MT'), null);
  assert.equal(plainSectionOf('DTR fencing panel', 'SQM'), null);
});
