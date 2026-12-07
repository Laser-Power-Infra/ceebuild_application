import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSupplierComparative, supplierKey, type SupplierQuote } from '../src/lib/planning/supplierComparative';
import { sectionKey } from '../src/lib/bom/parse';

let id = 1;
const q = (supplier: string, subject: string, value: number, effectiveFrom: string): SupplierQuote => ({ id: id++, kind: 'RM_RATE', subject, value, unit: 'Rs/kg', effectiveFrom, rateType: 'QUOTE', supplier });

const quotes = [
  q('Aanchal Ispat', 'CHANNEL', 50.5, '2026-11-25'),
  q('Aanchal Ispat', 'ANGLE', 50, '2026-11-25'),
  q('Aanchal Ispat', 'ISA75X75X6', 50, '2026-11-25'),
  q('Sanjay Steel', 'CHANNEL', 50, '2026-11-27'),
  q('Sanjay Steel', 'ISA50X50X6', 49, '2026-11-27'),
  q('Sanjay Steel', 'FLAT30X3', 55.5, '2026-11-27'),
  q('Sanjay Steel', 'ISA50X50X6', 60, '2026-12-05'), // future: not yet in force
];
const line = (id: number, sectionKey: string, lineType: string, wtKg: number) => ({ id, sectionKey, sectionLabel: sectionKey, barLengthMm: lineType === 'STANDARD' ? 6000 : 5904, lineType, bars: 10, bufferBars: 0, wtKg });

test('supplier comparative: size rate first, family next, lowest marked, 6 m-only supplier skipped on cut lengths', () => {
  const r = buildSupplierComparative(
    [line(1, 'ISMC75X40', 'STANDARD', 1000), line(2, 'ISMC75X40', 'CUSTOM', 2000), line(3, 'ISA50X50X6', 'STANDARD', 100), line(4, 'FLAT30X3', 'STANDARD', 10)],
    quotes,
    { date: '2026-11-30' },
  );
  assert.deepEqual(r.suppliers.map((s) => [s.name, s.quoteDate, s.standardOnly]), [['Aanchal Ispat', '2026-11-25', false], ['Sanjay Steel', '2026-11-27', true]]);
  const [a1, s1] = r.lines[0].cells;
  assert.equal(a1.ratePerKg, 50.5);
  assert.equal(a1.basis, 'FAMILY');
  assert.equal(s1.ratePerKg, 50);
  assert.equal(s1.lowest, true);
  assert.equal(r.lines[0].lowestKey, 'SANJAY STEEL');
  // cut length: Sanjay excluded, Aanchal lowest
  assert.equal(r.lines[1].cells[1].excluded, '6 m bars only');
  assert.equal(r.lines[1].cells[0].lowest, true);
  // size rate 49 beats family; the future 60 is ignored
  assert.equal(r.lines[2].cells[1].ratePerKg, 49);
  assert.equal(r.lines[2].cells[1].basis, 'SIZE');
  // flat: Aanchal has no flat quote here -> not quoted
  assert.equal(r.lines[3].cells[0].ratePerKg, null);
  assert.equal(r.lines[3].cells[1].value, 555);
  assert.deepEqual(r.totals.map((t) => [t.key, t.linesQuoted, t.value]), [['AANCHAL ISPAT', 3, 50.5 * 1000 + 50.5 * 2000 + 50 * 100], ['SANJAY STEEL', 3, 50000 + 4900 + 555]]);
  assert.equal(r.best.value, 50000 + 101000 + 4900 + 555);
  assert.equal(r.best.linesUnquoted, 0);
});

test('supplier names are grouped', () => {
  assert.equal(supplierKey('AANCHAL ISPAT LIMITED'), 'AANCHAL ISPAT');
  assert.equal(supplierKey('Anchal Ispat'), 'AANCHAL ISPAT');
  assert.equal(supplierKey('SANJAY STEEL CORPORATION'), 'SANJAY STEEL');
});

test('sectionKey: channel by depth only and plate by thickness', () => {
  assert.equal(sectionKey('ISMC 125'), 'ISMC125X65');
  assert.equal(sectionKey('ISMC 150'), 'ISMC150X75');
  assert.equal(sectionKey('ISMC 200'), 'ISMC200X75');
  assert.equal(sectionKey('ISMC 200x100'), 'ISMC200X75'); // wrong old name (IS 808: ISMC 200 = 200x75)
  assert.equal(sectionKey('ISMC 200x75x6'), 'ISMC200X75');
  assert.equal(sectionKey('ISMC 125x65x6'), 'ISMC125X65');
  assert.equal(sectionKey('PL 6'), 'PLATE6');
  assert.equal(sectionKey('Plate 25 mm'), 'PLATE25');
  assert.equal(sectionKey('PL 150x608x10'), 'PL150X608X10');
});

test('sectionKey keeps a decimal point (1.6 mm is never 16 mm)', () => {
  assert.equal(sectionKey('Flat 50x1.6'), 'FLAT50X1.6');
  assert.equal(sectionKey('FLAT50X1.6'), 'FLAT50X1.6');
  assert.equal(sectionKey('Sheet 1219 x 1.6 mm'), 'SHEET1219X1.6');
  assert.equal(sectionKey('Flat 50x6.0'), 'FLAT50X6');
  assert.equal(sectionKey('PL.10'), 'PLATE10');
  assert.equal(sectionKey('ISMC 200x75x6.2'), 'ISMC200X75');
  assert.equal(sectionKey('M.S. Flat 50x8'), 'FLAT50X8');
});
