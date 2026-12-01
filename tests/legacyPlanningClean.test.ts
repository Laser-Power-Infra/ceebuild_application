import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exclusionFor, findDuplicates, isFormulaResidue, isResidueCell, planningDupKey, s4Exclusion } from '../src/lib/legacy/planningClean';
import { viewSql } from '../src/lib/legacy/loadCore';

const header = ['FORMULA', 'PLANING NO @...', 'PARTY PO NO', 'PLANING NO', 'BOM SLNO', 'Item Description', 'Drg Mark No', 'PRODUCTION REQUIREMENT_QTY_NOS', 'BAL'];

test('residue cells: blank, zeros, #N/A, #REF!; real values are not', () => {
  for (const v of ['', ' ', '0', '0.000', '-', '#N/A', '#REF!', '#VALUE!', null, undefined]) assert.equal(isResidueCell(v), true, String(v));
  for (const v of ['1', '0.5', 'CPL0000001', 'CANCELLED', '65X6', '10-Jul-2025']) assert.equal(isResidueCell(v), false, v);
});

test('S4 exclusion: formula residue row vs cancelled line with no PLANING NO vs a real line', () => {
  const residue = ['0', '', '', '', '0', '', '', '0.000', '#N/A'];
  assert.equal(isFormulaResidue(residue), true);
  assert.equal(s4Exclusion(header, residue), 'FORMULA_RESIDUE');
  const cancelled = ['', 'CPL0000084@MC YET TO RECEIVED@BW26Y-00001', 'BW26Y-00001', '', '0', 'LT Pole Clamp (Type-II)', '8ABCL-2', '0', 'CANCELLED'];
  assert.equal(s4Exclusion(header, cancelled), 'NO_PLANNING_NO');
  const real = ['CPL00000011', 'CPL0000001@…', 'BW25Y-00006', 'CPL0000001', '1', 'Clamp', '8ABCL-1', '2200', '#N/A'];
  assert.equal(s4Exclusion(header, real), null);
  assert.equal(exclusionFor(undefined, header, residue), null, 'no rule configured = nothing excluded');
  assert.equal(exclusionFor(['formula_residue'], header, residue), 'FORMULA_RESIDUE');
});

test('duplicate key ignores BOM SL NO, spacing / case and number format; first line is kept', () => {
  const base = { planningNo: 'CPL0000001', poNumber: 'BW25Y-00006', markNo: '8ABCL-1', item: 'Clamp for Eye Hook Type-I', member: 'Pole Clamp-I', section: '65X6', lengthMm: '465', qtyPerSet: '1', sets: '2200', reqNos: '2200' };
  const rows = [
    { id: 10, ...base },
    { id: 11, ...base, reqNos: '2,200.000', item: 'clamp for eye hook  type-I' },
    { id: 12, ...base, reqNos: '1000' },
    { id: 13, ...base, markNo: '8 ABCL-1' },
    { id: 14, ...base, planningNo: '' },
  ];
  const dup = findDuplicates(rows, planningDupKey);
  assert.deepEqual([...dup], [[11, 10], [13, 10]]);
  assert.equal(planningDupKey(rows[4]), null);
});

test('views skip excluded rows and EXCLUDED sources', () => {
  const sql = viewSql('lg_planning_bom', 4, ['A']);
  assert.match(sql, /lg_row_flags f WHERE f\.lg_row_id = r\.id AND f\.excluded_reason IS NOT NULL/);
  assert.match(sql, /s\.status = 'ACTIVE'/);
});
