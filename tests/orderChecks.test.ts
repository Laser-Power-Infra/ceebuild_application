import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runOrderChecks, type OrderCheckInput, type OrderPiece } from '../src/lib/bomCheck/orderChecks';

const piece = (p: Partial<OrderPiece>): OrderPiece => ({ id: 1, rowNo: 1, markNo: 'EPC-1/R09', description: 'BRACING', section: 'L75X75X6', sectionKey: 'ISA75X75X6', lengthMm: 1832, qtyPerSet: 3, sets: 3, totalQty: 9, kgPerM: 6.8, totalWtKg: 112.118, raw: { Drawing: 'EPC-1' }, ...p });
const base = (p: Partial<OrderCheckInput> = {}): OrderCheckInput => ({
  pieces: [piece({})],
  drawingLines: [{ drawingNo: 'EPC-1', markNo: 'R09', description: 'BRACING', section: 'L75X75X6', sectionKey: 'ISA75X75X6', lengthMm: 1832, qtyPerSet: 3, category: 'STRUCTURE' }],
  sections: new Map([['ISA75X75X6', { kgPerM: 6.8, approved: true }], ['ISMC75X40', { kgPerM: 7.14, approved: true }]]),
  finishes: ['HDG'],
  tol: { lenTolMm: 2, wtTolPct: 2, kgmTolPct: 2, maxSupplyMm: 7000 },
  ...p,
});
const by = (i: OrderCheckInput) => Object.fromEntries(runOrderChecks(i).map((c) => [c.code, c]));

test('all six pass on a clean order BOM', () => {
  const c = by(base());
  assert.deepEqual(['C2', 'C4', 'C6', 'C7', 'C11'].map((k) => c[k].status), ['PASS', 'PASS', 'PASS', 'PASS', 'PASS']);
  assert.equal(c.C8.status, 'NA');
});

test('C6: typed kg/m off the section master (HT-007 R03 75 mm ISMC 75X40 typed 3.14)', () => {
  const c = by(base({ pieces: [piece({ markNo: 'EPC-1/R03-75', section: 'FT 75X40', sectionKey: 'ISMC75X40', lengthMm: 75, qtyPerSet: 1, sets: 321, totalQty: 321, kgPerM: 3.14, totalWtKg: 75.596 })] }));
  assert.equal(c.C6.status, 'FAIL');
  assert.match(c.C6.lines[0], /kg\/m 3.14 – standard 7.14/);
});

test('C4: section differs from the drawing unless changed on purpose; drawing line missing in the BOM', () => {
  const dl = [...base().drawingLines, { drawingNo: 'EPC-1', markNo: '928', description: 'FISH PLATE', section: 'FL50X8', sectionKey: 'FLAT50X8', lengthMm: 300, qtyPerSet: 12, category: 'STRUCTURE' }];
  const c = by(base({ drawingLines: dl, pieces: [piece({ section: 'L65X65X6', sectionKey: 'ISA65X65X6', kgPerM: null })] }));
  assert.equal(c.C4.status, 'FAIL');
  assert.ok(c.C4.lines.some((l) => /section L65X65X6 – drawing L75X75X6/.test(l)));
  assert.ok(c.C4.lines.some((l) => /928 FISH PLATE.*not in the BOM/.test(l)));
  const ok = by(base({ pieces: [piece({ section: 'L65X65X6', sectionKey: 'ISA75X75X6', raw: { Drawing: 'EPC-1', Remark: 'Section changed from L65X65X6 (accepted by Lanarsy)' } })] }));
  assert.equal(ok.C4.status, 'PASS');
});

test('C7 blank qty is a hard fail; C11 over the supply length; C2 finish missing', () => {
  const c = by(base({ pieces: [piece({ totalQty: null }), piece({ id: 2, rowNo: 2, lengthMm: 7500, totalWtKg: null })], finishes: ['HDG', null] }));
  assert.equal(c.C7.status, 'FAIL');
  assert.equal(c.C7.hardFail, true);
  assert.equal(c.C11.status, 'FAIL');
  assert.equal(c.C2.status, 'FAIL');
});

test('C6 / C11: a bought-out row (Category Bought-out) is never a section fault', () => {
  const c = by(base({ pieces: [piece({}), piece({ id: 2, rowNo: 2, markNo: 'GI-PIPE-150NB', section: 'GI PIPE 150 NB', sectionKey: 'PIPE150NB', raw: { Category: 'Bought-out' } })] }));
  assert.equal(c.C6.status, 'PASS');
});
