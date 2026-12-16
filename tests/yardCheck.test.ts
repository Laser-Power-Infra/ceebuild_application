import { test } from 'node:test';
import assert from 'node:assert/strict';
import { factoryApprovalText, heldForKeys, matchYardPieces } from '../src/lib/rm/yardCheck';
import { recheckNote } from '../src/lib/rm/metFromStock';

const row = (id: number, pcs: number) => ({ id, sectionKey: 'ISMC100X50', lengthMm: 2200, pcs, note: recheckNote('NC26Y-00016', 'x [KEEP FOR NC26Y-00008 / NC26Y-00016]') });
const piece = (id: number, markNo: string, open: number, drawing: string | null) => ({ bomPieceId: id, markNo, sectionKey: 'ISMC100X50', lengthMm: 2200, open, drawing });

test('held for one order only, whatever the older tag says', () => assert.deepEqual(heldForKeys(row(1, 3).note).length, 1));
test('only marks with an approved drawing; split over rows; never more than open or held', () => {
  const m = matchYardPieces([row(65, 1), row(66, 5)], [piece(1, 'TOP-CHNL-11KV', 2, 'CHNL-STIP-04/P'), piece(2, 'BASE-CHNL-11KV', 4, null)]);
  assert.deepEqual(m.lines, [{ rowId: 65, bomPieceId: 1, markNo: 'TOP-CHNL-11KV', pcs: 1 }, { rowId: 66, bomPieceId: 1, markNo: 'TOP-CHNL-11KV', pcs: 1 }]);
  assert.deepEqual(m.noDrawing, ['BASE-CHNL-11KV']);
});
test('another length or section is never matched', () => assert.equal(matchYardPieces([row(1, 5)], [{ ...piece(1, 'X', 2, 'D'), lengthMm: 3200 }]).lines.length, 0));
test('one message with a list', () => assert.match(factoryApprovalText(['A', 'B'], 'https://x/my-tasks'), /2 naya kaam[\s\S]*1\. A\n2\. B/));
