import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indentTiles } from '../src/lib/orderExec/purchase';

test('purchase tiles: draft and legacy indents counted separately, never in To order', () => {
  const tiles = indentTiles(
    [
      { orderId: 1, sectionKey: 'PLATE10', sectionLabel: 'Plate 10', requiredKg: 2100, orderedKg: 0 },
      { orderId: 2, sectionKey: 'ISA50X50X5', sectionLabel: 'ISA 50x50x5', requiredKg: 3000, orderedKg: 0, kind: 'DRAFT' },
      { orderId: 3, sectionKey: 'ISA50X50X5', sectionLabel: 'ISA 50x50x5', requiredKg: 8000, orderedKg: 8000, kind: 'LEGACY' },
    ],
    new Map([['ISA50X50X5', 5000]]),
  );
  const isa = tiles.find((t) => t.sectionKey === 'ISA50X50X5')!;
  assert.deepEqual([isa.requiredKg, isa.receivedKg, isa.toOrderKg, isa.draftKg, isa.legacyKg, isa.orders], [0, 0, 0, 3000, 8000, 0]);
  const pl = tiles.find((t) => t.sectionKey === 'PLATE10')!;
  assert.deepEqual([pl.requiredKg, pl.toOrderKg, pl.draftKg, pl.legacyKg], [2100, 2100, 0, 0]);
  const total = tiles.reduce((a, t) => a + t.requiredKg + t.draftKg + t.legacyKg, 0);
  assert.equal(total, 13100);
});
