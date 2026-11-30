import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertRate, flatKgPerMetre, normUnit } from '../src/lib/costing/unitAlias';

test('units as typed on enquiries', () => {
  assert.equal(normUnit('Mtr'), 'M');
  assert.equal(normUnit('RMT'), 'M');
  assert.equal(normUnit('Kg.'), 'KG');
  assert.equal(normUnit('Nos'), 'NOS');
  assert.equal(normUnit('20182'), null); // a qty typed into the unit field (CEE-000540)
  assert.equal(normUnit(''), null);
});

test('GI strip 25x3 per kg -> per metre (CEE-000540)', () => {
  const kgm = flatKgPerMetre('GI|STRIP|25X3');
  assert.equal(kgm, 0.5888);
  assert.equal(convertRate(82, 'KG', 'M', kgm), 48.28);
  assert.equal(convertRate(48.28, 'M', 'KG', kgm), 82);
  assert.equal(convertRate(50, 'KG', 'MT', null), 50000);
  assert.equal(convertRate(50, 'KG', 'M', null), null);
  assert.equal(flatKgPerMetre('GI|ANGLE|50X50X6'), null);
});
