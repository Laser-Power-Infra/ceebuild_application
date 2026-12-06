import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legacyBars, legacyIndentNo, planLegacyIndents, type LegacyRegLine } from '../src/lib/legacy/legacyIndent';

test('legacy bars (Fix 17): piece length is never a bar, pieces are never bars', () => {
  // 46 MT of a 25x3 flat (0.589 kg/m) with the register length = the 900 mm piece: 6 m bars, not 50,000+ "bars".
  const piece = legacyBars({ kg: 46000, kgPerM: 0.589, registerLenMm: 900, pieceLenMm: 900, stdBarMm: 6000 });
  assert.equal(piece.barLengthMm, 6000);
  assert.equal(piece.bars, Math.ceil(46000 / (6 * 0.589)));
  // a real custom bar longer than the piece is kept
  assert.equal(legacyBars({ kg: 1000, kgPerM: 5, registerLenMm: 4500, pieceLenMm: 1500, stdBarMm: 6000 }).bars, 45);
  // a full-length member over the standard bar keeps its own length
  assert.equal(legacyBars({ kg: 900, kgPerM: 10, registerLenMm: 9000, pieceLenMm: 9000, stdBarMm: 6000 }).barLengthMm, 9000);
  // no weight = 0 ("–")
  assert.equal(legacyBars({ kg: null, kgPerM: 5, registerLenMm: 6000, pieceLenMm: null, stdBarMm: 6000 }).bars, 0);
});

const line = (o: Partial<LegacyRegLine>): LegacyRegLine => ({
  id: 1, orderId: 7, markNo: '8 sc-1', section: 'ISA 50x50x5', sectionKey: 'ANGLE 50X50X5', indentKind: 'INDENT', indentNo: 'CIND101/25-26',
  rmOrderLengthMm: null, rmKgPerM: null, rmOrderQty: null, rmIndentWtKg: null, reqKg: null, reqNos: null, lengthMm: null, ...o,
});

test('old indents: one per CIND + one from stock, lines per mark, purchase from the PO lines', () => {
  const po = [{ poNo: 'CB-PO/21/2025-26', indentNo: 'CIND 101/25-26', party: 'Aanchal', itemName: 'MS ANGLE 50X50X5', rate: 49.8, poQty: 1000, grnQty: 1000, orderDate: '2025-06-03' }];
  const p = planLegacyIndents(
    [
      line({ id: 1, rmOrderQty: 113, rmKgPerM: 3.77 }),
      line({ id: 2, markNo: 'SC-2', reqNos: 4.2 }),
      line({ id: 3, indentKind: 'FROM_STOCK', indentNo: null, reqKg: 50, rmOrderLengthMm: 5200 }),
      line({ id: 4, indentKind: 'NONE', indentNo: null }),
      line({ id: 5, sectionKey: null }),
    ],
    po,
    () => 3.8,
  );
  assert.deepEqual(p.indents.map((i) => i.indentNo), [legacyIndentNo(7, 'CIND101/25-26'), 'LG-7-STOCK']);
  const [a, s] = p.indents;
  assert.equal(a.lines.length, 2);
  assert.equal(a.lines[0].bars, 5, '113 kg / (6 m × 3.77) = 4.99 → 5 bars');
  assert.equal(a.lines[0].forMark, '8 SC-1');
  assert.equal(a.lines[0].orderedToKind, 'SUPPLIER');
  assert.equal(a.lines[0].orderRef, 'CB-PO/21/2025-26');
  assert.equal(a.lines[1].bars, 0, 'no weight: bars not known (pieces are never bars)');
  assert.equal(s.lines[0].orderedToKind, 'STOCK');
  assert.equal(s.lines[0].lineType, 'CUSTOM');
  assert.equal(s.lines[0].bars, 3, '50 kg / (5.2 m × 3.8 kg/m) = 2.53 → 3');
  assert.deepEqual(p.skipped.map((x) => x.registerLineId), [4, 5]);
});

test('old indent without a PO line stays "not ordered" with the reason', () => {
  const p = planLegacyIndents([line({ id: 9, indentNo: 'CIND5/24-25' })], [], () => null);
  assert.equal(p.indents[0].lines[0].orderedToKind, 'NOT_ORDERED');
  assert.match(p.indents[0].lines[0].note, /No ERP PO line|not traced/);
  assert.equal(p.indents[0].lines[0].bars, 0);
});
