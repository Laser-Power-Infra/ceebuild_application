import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sectionKey, sectionKeyWithMaster, sectionMasterIndex } from '../src/lib/bom/parse';
import { currentKeyKgm, planMaster, planRekey, rekey, type MasterRow } from '../src/lib/bom/sectionRekey';
import { sameSection } from '../src/lib/drawingValidation/data';

const master = sectionMasterIndex([
  { sectionKey: 'ISMC75X40', sectionType: 'CHANNEL' },
  { sectionKey: 'FLAT50X8', sectionType: 'FLAT' },
  { sectionKey: 'ISA75X75X6', sectionType: 'ANGLE' },
  { sectionKey: 'ISMC50X25', sectionType: 'CHANNEL' },
]);

test('Puja point 2: every spelling of a section gives one key', () => {
  for (const s of ['FT 75X40', 'ISMC 75x40', 'ISMC75X40', 'FT75X40', 'MC 75 x 40', 'ISMC 75X40X4.8']) assert.equal(sectionKey(s), 'ISMC75X40', s);
  for (const s of ['FL 50X8', 'FT 50X8', 'Flat 50x8', 'FLAT50X8', 'MS Flat 50 x 8 mm']) assert.equal(sectionKey(s), 'FLAT50X8', s);
  for (const s of ['L75X75X6', 'Angle 75x75x6', 'ISA75X75X6', 'ISA 75 X 75 X 6', 'L 75x75x6mm']) assert.equal(sectionKey(s), 'ISA75X75X6', s);
  // with the master the same
  for (const s of ['FT 75X40', 'ISMC 75x40', 'FL 50X8', 'FT 50X8', 'Flat 50x8', 'L75X75X6', 'Angle 75x75x6']) assert.equal(sectionKeyWithMaster(s, master), sectionKey(s), s);
});

test('FT / FL decided by the section master when the size rule says flat', () => {
  // Size rule: 25 < 30 -> flat; the master has the channel 50x25 and no flat 50x25 -> channel.
  assert.equal(sectionKey('FT 50X25'), 'FLAT50X25');
  assert.equal(sectionKeyWithMaster('FT 50X25', master), 'ISMC50X25');
  assert.equal(sectionKeyWithMaster('FL 50x25', master), 'ISMC50X25');
  // "Flat" written out stays a flat (only FT / FL are ambiguous) …
  assert.equal(sectionKeyWithMaster('Flat 50x25', master), 'FLAT50X25');
  // … unless it is an already stored key, where the spelling is lost.
  assert.equal(sectionKeyWithMaster('FLAT50X25', master, { storedKey: true }), 'ISMC50X25');
  // Both or neither in the master: the size rule stands.
  const both = sectionMasterIndex([{ sectionKey: 'ISMC50X25', sectionType: 'CHANNEL' }, { sectionKey: 'FLAT50X25', sectionType: 'FLAT' }]);
  assert.equal(sectionKeyWithMaster('FT 50X25', both), 'FLAT50X25');
  assert.equal(sectionKeyWithMaster('FT 50X25', new Map()), 'FLAT50X25');
  // Reverse: size rule says channel, the master has only the flat.
  const flatOnly = sectionMasterIndex([{ sectionKey: 'FLAT65X32', sectionType: 'FLAT' }]);
  assert.equal(sectionKey('FT 65X32'), 'ISMC65X32');
  assert.equal(sectionKeyWithMaster('FT 65X32', flatOnly), 'FLAT65X32');
  // A stored ISMC key is never turned into a flat.
  assert.equal(sectionKeyWithMaster('ISMC65X32', flatOnly, { storedKey: true }), 'ISMC65X32');
  // Untyped master rows count by the family of their key.
  assert.equal(sectionKeyWithMaster('FT 50X25', sectionMasterIndex([{ sectionKey: 'ISMC50X25' }])), 'ISMC50X25');
});

test('rekey of stored keys: old spellings move, current keys and categories stay', () => {
  assert.equal(rekey('FT75X40', master), 'ISMC75X40');
  assert.equal(rekey('FLAT75X40', master), 'ISMC75X40');
  assert.equal(rekey('L75X75X6', master), 'ISA75X75X6');
  assert.equal(rekey('ANGLE75X75X6', master), 'ISA75X75X6');
  assert.equal(rekey('FL50X8', master), 'FLAT50X8');
  assert.equal(rekey('ISMC75X40X4.8', master), 'ISMC75X40');
  assert.equal(rekey('ISMC75X40', master), null);
  assert.equal(rekey('FLAT50X8', master), null);
  assert.equal(rekey('FLAT', master), null);
  assert.equal(rekey('Steel / RM – Flat', master), null);
  assert.equal(rekey('PLATE6', master), null);
  assert.equal(rekey('RB16', master), null);
  assert.equal(rekey('PIPE20NB', master), null);
});

test('planRekey lists changes and texts that cannot be mapped', () => {
  const { changes, cannotMap } = planRekey(
    [
      { table: 'rm_receipt_lots', column: 'section_key', value: 'FT75X40', rows: 4 },
      { table: 'rm_receipt_lots', column: 'section_key', value: 'ISMC75X40', rows: 2 },
      { table: 'bom_pieces', column: 'section_key', value: 'ISA90X90X8', rows: 3 },
      { table: 'tally_item_map', column: 'section_key', value: 'Steel / RM – Flat', rows: 1 },
      { table: 'bom_pieces', column: 'section_key', value: 'XYZ 12 odd', rows: 1 },
    ],
    master,
  );
  assert.deepEqual(changes.map((c) => [c.value, c.newKey, c.rows]), [['FT75X40', 'ISMC75X40', 4]]);
  assert.deepEqual(cannotMap.map((c) => [c.value, c.key]), [['ISA90X90X8', 'ISA90X90X8'], ['XYZ 12 odd', 'XYZ12ODD']]);
});

test('planMaster: rename a lone old spelling, merge duplicates keeping the locked row', () => {
  const row = (id: number, sectionKey: string, o: Partial<MasterRow> = {}): MasterRow => ({ id, sectionKey, label: sectionKey, kgPerM: 7.14, kgLocked: false, stdBasis: null, approved: true, sectionType: null, ...o });
  const { renames, merges } = planMaster([
    row(1, 'FT75X40'),
    row(2, 'ISMC75X40', { kgLocked: true, stdBasis: 'IS 808' }),
    row(3, 'L50X50X6'),
    row(4, 'FLAT50X8'),
    row(5, 'FL50X8', { kgLocked: true }),
  ]);
  assert.deepEqual(renames.map((r) => [r.row.id, r.newKey]), [[3, 'ISA50X50X6']]);
  assert.deepEqual(merges.map((m) => [m.key, m.keep.id, m.others.map((o) => o.id)]), [['ISMC75X40', 2, [1]], ['FLAT50X8', 5, [4]]]);
});

test('kg/m of an old stored key is found through the current key (weights in MT no longer skipped)', () => {
  const kgm = currentKeyKgm([
    { sectionKey: 'ISMC75X40', sectionType: 'CHANNEL', kgPerM: 7.14 },
    { sectionKey: 'FL50X8', sectionType: 'FLAT', kgPerM: 3.14 },
  ]);
  assert.equal(kgm('ISMC75X40'), 7.14);
  assert.equal(kgm('FT75X40'), 7.14);
  assert.equal(kgm('FLAT75X40'), 7.14);
  assert.equal(kgm('FLAT50X8'), 3.14); // master row still on an old spelling
  assert.equal(kgm('XYZ1', 'FT 75 x 40'), 7.14);
  assert.equal(kgm('ISA90X90X8'), null);
});

test('drawing validation compares sections by key', () => {
  assert.equal(sameSection('FT 75X40', 'ISMC 75x40'), true);
  assert.equal(sameSection('L75X75X6', 'Angle 75x75x6'), true);
  assert.equal(sameSection('FL 50X8', 'Flat 50x8'), true);
  assert.equal(sameSection('FL 50X8', 'Flat 50x6'), false);
});
