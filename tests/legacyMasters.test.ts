import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatKgm, roundKgm, squareKgm, legacySection, keyStandard, stdUnitWt, pctDiff, legacyNum } from '../src/lib/legacy/sectionWeights';
import { itemKey, normMark, planningMark, partyKey, mergeParties } from '../src/lib/legacy/masters';
import { gridToSheet, jsonToSheet, viewColumns, tableName, checkRows, viewSql } from '../src/lib/legacy/loadCore';

test('kg/m formulas: flats W x T x 0.00785, rounds d² x 0.00617, squares a² x 0.00785', () => {
  assert.equal(flatKgm(25, 3), 0.589);
  assert.equal(flatKgm(50, 6), 2.355);
  assert.equal(flatKgm(75, 6), 3.533);
  assert.equal(roundKgm(16), 1.58);
  assert.equal(roundKgm(20), 2.468);
  assert.equal(squareKgm(10), 0.785);
});

test('legacy section spellings map to the section master key', () => {
  assert.deepEqual([legacySection('FLAT', '50X6')!.key, legacySection('FLAT', '50X6')!.formulaKgm], ['FLAT50X6', 2.355]);
  assert.equal(legacySection('MS ROUND', 'Ø16MM')!.key, 'RB16');
  assert.equal(legacySection('CHANNEL', '100X50X6')!.key, 'ISMC100X50');
  assert.equal(legacySection('ISMC', 'ismc125x65')!.key, 'ISMC125X65');
  assert.equal(legacySection('ANGLE', '50X50X6')!.key, 'ISA50X50X6');
  assert.equal(legacySection('ANGLE', '50X50X6')!.formulaKgm, null, 'angles come from IS 808, not a formula');
  assert.equal(legacySection('GI PIPE-MEDIUM', '40NB(3.2MMWALLTHIK)')!.key, 'PIPE40NB');
  assert.equal(legacySection('PIPE', 'Ø20NBPIPE(CLASS-B)')!.key, 'PIPE20NB');
  assert.equal(legacySection('PLATE', '100X6')!.key, 'FLAT100X6');
  assert.equal(legacySection('SQ.BAR', '12MM')!.key, 'SQ12');
  const plate = legacySection('PLATE', '200X200X6')!;
  assert.equal(plate.family, 'PLATE');
  assert.equal(plate.pieceWtKg, 1.884);
  const nut = legacySection('HEX NUT', 'M16')!;
  assert.equal(nut.family, 'BOUGHT_OUT');
  assert.equal(nut.rawMaterial, false);
  assert.equal(legacySection('SHEET', '1219X1.6')!.key, 'SHEET1219X1.6');
  assert.equal(legacySection('STAY-11-EYE-BOLT', 'Ø16MM')!.family, 'BOUGHT_OUT');
});

test('existing master keys: family, basis, formula', () => {
  assert.deepEqual(keyStandard('FLAT50X6'), { family: 'FLAT', basis: 'width x thk x 0.00785', formulaKgm: 2.355 });
  assert.equal(keyStandard('PLATE6')!.formulaKgm, 47.1);
  assert.equal(keyStandard('ISMC75X40')!.formulaKgm, null);
  assert.equal(keyStandard('HEXNUTM16'), null);
});

test('unit weight is calculated, never typed: kg/m x length / 1000, else weight per piece', () => {
  assert.equal(stdUnitWt(2.355, 350), 0.824);
  assert.equal(stdUnitWt(null, 350, 0.471), 0.471);
  assert.equal(stdUnitWt(2.355, null), null);
  assert.equal(pctDiff(1.45, 1.561), -7.11);
  assert.equal(legacyNum('#N/A'), null);
  assert.equal(legacyNum('1,234.5'), 1234.5);
});

test('item key = mark + section + length', () => {
  assert.equal(normMark(' 02-01. '), '02-01');
  assert.equal(itemKey('02-01.', 'FLAT50X8', '497'), '02-01|FLAT50X8|497');
  assert.equal(itemKey('cl-12(1)', 'FLAT50X6', '796.0'), 'CL-12(1)|FLAT50X6|796');
  assert.equal(itemKey('1ISO-7', 'FLAT150X10', '150x150'), '1ISO-7|FLAT150X10|150X150');
  assert.equal(planningMark('8 SC-1'), 'SC-1');
  assert.equal(planningMark('33 V'), '33 V');
});

test('party spellings merge into one party with aliases', () => {
  assert.equal(partyKey('LASER POWER & INFRA PVT. LTD.- (WB)'), 'LASERPOWERINFRA');
  assert.equal(partyKey('Laser Power & Infra Limited (Assam)'), 'LASERPOWERINFRA');
  assert.equal(partyKey('DCPOWER PRODUCTS PRIVATE LIMITED'), 'DCPOWERPRODUCTS');
  assert.equal(partyKey('0'), '');
  const groups = mergeParties(
    [
      { name: 'DC POWER PRODUCTS PRIVATE LIMITED', type: 'Galvanising', source: 'S1', rows: 1103 },
      { name: 'DCPOWER PRODUCTS PRIVATE LIMITED', type: 'Galvanising', source: 'S1', rows: 120 },
      { name: 'Dc Power', type: 'Re-galvanising', source: 'S1', rows: 5 },
      { name: 'Sinha Enterprise', type: 'Galvanising', source: 'S1', rows: 403 },
      { name: 'SINHA', type: 'Galvanising', source: 'S4', rows: 10 },
      { name: 'Sudharshan Enterprise', type: 'ANIL', source: 'S1', rows: 166 },
      { name: 'Sudarshan Enterprise', type: 'ANIL', source: 'S1', rows: 593 },
      { name: 'KMC', type: 'Galvanising', source: 'S4', rows: 2 },
      { name: 'KMC UDDYOG', type: 'Galvanising', source: 'S1', rows: 767 },
    ],
    { SUDHARSHAN: 'SUDARSHAN' },
    { SINHAENTERPRISE: 'Sinha Enterprise' },
  );
  const by = (n: string) => groups.find((g) => g.name.toUpperCase().startsWith(n))!;
  assert.equal(groups.length, 4);
  assert.equal(by('DC POWER').aliases.length, 3);
  assert.deepEqual(by('DC POWER').types, ['Galvanising', 'Re-galvanising']);
  assert.equal(by('DC POWER').name, 'DC POWER PRODUCTS PRIVATE LIMITED', 'most used spelling');
  assert.equal(by('SINHA').aliases.length, 2);
  assert.equal(by('SUDARSHAN').aliases.length, 2);
  assert.equal(by('KMC').aliases.length, 2);
});

test('as-is loader core: header, blank rows, duplicate headers, view', () => {
  const sheet = gridToSheet([['ID', 'CUTTING', 'CUTTING', ''], ['1', '5', '6', ''], ['', '', '', ''], ['2', '7', '', 'x'], ['', ''], ['']], 1, 1);
  assert.deepEqual(sheet.rows.map((r) => r.row), [2, 4]);
  assert.equal(sheet.blankRows, 1, 'trailing blank rows are not counted');
  assert.deepEqual(viewColumns(sheet.header), ['ID', 'CUTTING', 'CUTTING (2)', 'col_4']);
  assert.deepEqual(viewColumns(['source_row']), ['source_row (sheet)']);
  assert.equal(tableName('lg_derived_', '8b Item (mark) master'), 'lg_derived_8b_item_mark_master');
  const j = jsonToSheet({ header: ['PLANING NO', 'X'], rows: [{ row: 4, values: ['CPL1', 1] }, { row: 5, values: ['', '0'] }, { row: 6, values: ['', ''] }] }, 3);
  assert.equal(j.rows.length, 2);
  assert.deepEqual(j.rows[0].values, ['CPL1', '1'], 'all cells kept as text');
  assert.deepEqual(checkRows(j, [{ column: 'PLANING NO', when: 'blank', reason: 'no planning no' }]), [{ reason: 'no planning no', rows: [5] }]);
  assert.match(viewSql('lg_x', 3, ['A "q"']), /r\.vals->>0 AS "A ""q"""/);
});
