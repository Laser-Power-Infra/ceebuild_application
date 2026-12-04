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
