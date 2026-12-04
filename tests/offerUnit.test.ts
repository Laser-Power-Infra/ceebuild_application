import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offerUnitOfQtn, quoteUnitAfterUomChange } from '../src/lib/offer/offerUnit';

test('CEE-000540: enquiry changed Mtr -> KG, the quote unit Mtr follows to KG', () => {
  assert.equal(quoteUnitAfterUomChange('Mtr', 'Mtr', 'KG'), 'KG');
  assert.equal(quoteUnitAfterUomChange('MTR', 'Mtr (quote unit = enquiry unit)', 'KG'), 'KG');
});

test('a quote unit deliberately different from the enquiry unit is kept; blank stays blank', () => {
  assert.equal(quoteUnitAfterUomChange('SET', 'KG', 'NOS'), undefined);
  assert.equal(quoteUnitAfterUomChange('Mtr', '', 'KG'), undefined);
  assert.equal(quoteUnitAfterUomChange('Mtr', null, 'KG'), undefined);
});

test('UNIT OF QTN column: converted rate prints the enquiry unit, otherwise the quote unit', () => {
  assert.equal(offerUnitOfQtn({ uom: 'SET', uomOfQtn: 'KG', offer: { same: false, rate: 1500, mismatch: null } }), 'SET');
  assert.equal(offerUnitOfQtn({ uom: 'KG', uomOfQtn: 'KG', offer: { same: true, rate: 86.14, mismatch: null } }), 'KG');
  assert.equal(offerUnitOfQtn({ uom: 'KG', uomOfQtn: 'Mtr', offer: { same: false, rate: null, mismatch: 'unit mismatch' } }), 'Mtr');
  assert.equal(offerUnitOfQtn({ uom: 'NOS', uomOfQtn: null, unitWtOfMemberKg: 'SET' }), 'SET');
});

import { isServiceLine } from '../src/lib/offer/serviceLine';
import { offerBlockers } from '../src/lib/offer/autoSend';

test('CEE-000536: freight per trip is a service line (no finish, no unit / value blocker)', () => {
  assert.equal(isServiceLine({ ourItemName: 'Freight', itemNameParty: 'Freight to KESCo (Kanpur) – space basis, 14 sets per truck', uom: 'TRIP' }), true);
  assert.equal(isServiceLine({ ourItemName: 'Fabricated Structures', itemNameParty: 'Transportation charges', uom: 'LS' }), true);
  assert.equal(isServiceLine({ ourItemName: 'DTR Fencing', itemNameParty: 'Sl 7.08 – DTR fencing Type A', uom: 'SQM' }), false);
  const fin = (f: string | null | undefined) => !!f;
  const lines = [
    { itemNameParty: 'DTR fencing', finish: 'HDG', offer: { same: true, rate: 991, value: 7452320, mismatch: null } },
    { itemNameParty: 'Freight', separateLine: true, serviceLine: true, finish: null, offer: { same: true, rate: 43745, value: null, mismatch: null } },
  ];
  assert.deepEqual(offerBlockers(lines, fin), []);
  // A structure line without a value still holds the offer.
  assert.equal(offerBlockers([{ ...lines[0], offer: { same: true, rate: 991, value: null, mismatch: null } }], fin).length, 1);
});
