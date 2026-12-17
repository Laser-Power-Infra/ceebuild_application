import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callItemName, ITEM_NAME } from '../src/lib/inspection/callLetter';

test('fabricated structure keeps the default item name', () => {
  assert.equal(callItemName([{ section: 'ISA 50x50x6', preGalvanised: false, boughtOut: false }]), ITEM_NAME);
  assert.equal(callItemName([]), ITEM_NAME);
});

test('Bihar pipe earthing call: GI pipe + bought-out bolts', () => {
  assert.equal(
    callItemName([
      { section: '40NBX3.2MM THIK PIPE', preGalvanised: true, boughtOut: false },
      { section: 'M12X40MM', preGalvanised: false, boughtOut: true },
    ]),
    'GI PIPE EARTHING SETS',
  );
});

test('only bought-out items, no pipe', () => {
  assert.equal(callItemName([{ section: 'M12', preGalvanised: false, boughtOut: true }]), 'GALVANIZED MATERIALS (BOUGHT-OUT / PRE-GALVANISED)');
});

test('a mixed lot with any fabricated line stays structure', () => {
  assert.equal(
    callItemName([
      { section: '40NB', preGalvanised: true, boughtOut: false },
      { section: 'ISMC 100x50', preGalvanised: false, boughtOut: false },
    ]),
    ITEM_NAME,
  );
});
