import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countDiff, itemsFromIndents, normUom, stagesLeft, wipItem, wipText } from '@/lib/stores/wip';
import { itemKey } from '@/lib/stores/storesMaster';

test('stages left after the stage completed; ticked stages win; finished = none', () => {
  assert.deepEqual(stagesLeft('SEMI_FINISHED', 'WELDING', null), ['THREADING', 'MARKING', 'GALVANISING', 'PAINTING', 'INSPECTION', 'PACKING']);
  assert.deepEqual(stagesLeft('SEMI_FINISHED', 'CUTTING', ['CUTTING', 'HOLING', 'GALVANISING', 'INSPECTION']), ['HOLING', 'GALVANISING', 'INSPECTION']);
  assert.deepEqual(stagesLeft('SEMI_FINISHED', 'CUTTING', null, ['GALVANISING', 'HOLING']), ['HOLING', 'GALVANISING']);
  assert.deepEqual(stagesLeft('FINISHED', null, null), []);
});

test('work text and item per order + mark', () => {
  assert.equal(wipText('SEMI_FINISHED', 'HOLING', ['GALVANISING'], '2 holes short'), 'Punching / drilling done · left: Galvanising · 2 holes short');
  assert.equal(wipText('FINISHED', 'PACKING', [], null), 'Finished – ready for dispatch');
  assert.deepEqual(wipItem('FINISHED', 'PO/12', 'sc-1', 'Stay clamp'), { name: 'FG SC-1 Stay clamp (PO PO/12)', key: 'FG|PO/12|SC-1' });
});

test('items from all indents: new keys only, RM as RM_SECTION in kg, BO / ERP by name', () => {
  const existing = new Set([itemKey('Cutting wheel 14"')]);
  const got = itemsFromIndents(
    [
      { name: 'ISA 50x50x5', uom: 'KG', source: 'RM' },
      { name: 'isa  50X50X5', uom: 'KG', source: 'RM' },
      { name: 'Foundation bolt M20 x 600', uom: null, source: 'BO' },
      { name: 'Earthing strip', uom: null, source: 'BO' },
      { name: 'CUTTING WHEEL 14 INCH', uom: 'Nos', source: 'ERP' },
      { name: 'Hydraulic oil 68', uom: 'Ltr', source: 'ERP' },
      { name: '123', uom: null, source: 'ERP' },
      { name: '', uom: null, source: 'ERP' },
    ],
    existing,
  );
  assert.deepEqual(got.map((g) => [g.name, g.category, g.uom, g.source]), [
    ['ISA 50x50x5', 'RM_SECTION', 'KG', 'INDENT_RM'],
    ['Foundation bolt M20 x 600', 'FASTENER', 'NOS', 'INDENT_BO'],
    ['Earthing strip', 'EARTHING', 'NOS', 'INDENT_BO'],
    ['Hydraulic oil 68', 'SPARE', 'L', 'INDENT_ERP'],
  ]);
  assert.equal(normUom('kgs', 'NOS'), 'KG');
  assert.equal(normUom(null, 'NOS'), 'NOS');
});

test('count difference = physical − book', () => {
  assert.equal(countDiff(10, 8.5), -1.5);
  assert.equal(countDiff(10, 10), 0);
});
