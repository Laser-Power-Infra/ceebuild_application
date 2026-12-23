import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LCC_DRAWING_NO, LCC_OLD_NO, renameInRaw } from '../src/lib/drawingmap/lccDrawingNo';

test('LCC: only a value that is exactly the approval no. becomes the drawing no.', () => {
  assert.deepEqual(renameInRaw({ approvedDrawingNo: LCC_OLD_NO, source: `R3 – ${LCC_OLD_NO}`, qty: 4 }), { approvedDrawingNo: LCC_DRAWING_NO, source: `R3 – ${LCC_OLD_NO}`, qty: 4 });
  assert.equal(renameInRaw({ approvedDrawingNo: LCC_DRAWING_NO }), null);
  assert.equal(renameInRaw(null), null);
});
