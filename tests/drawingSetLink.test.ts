import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeDrawingSetToken, orderForDrawingSetToken } from '../src/lib/drawingmap/setLink';
import { isPublicPath } from '../src/lib/auth/publicPaths';

const S = 'x'.repeat(40);
test('drawing set link: valid for its order, refused when tampered / expired / other secret', () => {
  const t = makeDrawingSetToken(2, S, 1_800_000_000_000);
  assert.equal(orderForDrawingSetToken(t, S, 1_800_000_000_000), 2);
  assert.equal(orderForDrawingSetToken(t.replace(/^2\./, '3.'), S, 1_800_000_000_000), null);
  assert.equal(orderForDrawingSetToken(t, S, 1_800_000_000_000 + 8 * 86400_000), null);
  assert.equal(orderForDrawingSetToken(t, 'y'.repeat(40), 1_800_000_000_000), null);
  assert.equal(orderForDrawingSetToken('junk', S), null);
  assert.ok(isPublicPath('/drawing-set/abc'));
  assert.ok(!isPublicPath('/drawing-set/'));
});
