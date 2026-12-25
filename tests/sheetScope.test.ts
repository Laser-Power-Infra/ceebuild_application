import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { outOfScopeRows, dedupePieces, derivedSets } from '../src/lib/bom/sheetScope';

describe('client BOM sheet scope (Puja 25-12-2026)', () => {
  const r = (markNo: string | null, totalQty: number | null) => ({ markNo, totalQty, qtyPerSet: null, sets: null });
  it('marks with qty 0 / blank are out of this order, their welded child rows too', () => {
    const rows = [r('11V', 0), r('11F', null), r(null, null), r('DP-1', 11), r(null, null), r('DP-2', 0)];
    assert.deepEqual([...outOfScopeRows(rows)], [0, 1, 2, 5]);
  });
  it('a sheet with no quantity at all is not a mark list – nothing removed', () => {
    assert.equal(outOfScopeRows([r('A', null), r('B', 0)]).size, 0);
  });
  it('AI-read rows read twice are kept once', () => {
    const p = { markNo: '8SC-1', section: 'Flat 65x6', lengthMm: 397, qtyPerSet: 2 };
    assert.equal(dedupePieces([p, { ...p }, { ...p, markNo: '8SC-2' }]).length, 2);
  });
  it('derived sets = PO kg ÷ kg per set, whole sets', () => {
    assert.equal(derivedSets(77540, 10), 7754);
    assert.equal(derivedSets(1000, 300), 3);
    assert.equal(derivedSets(null, 10), null);
    assert.equal(derivedSets(1000, 0), null);
  });
});
