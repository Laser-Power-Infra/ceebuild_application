import test from 'node:test';
import assert from 'node:assert/strict';
import { errOf, isFresh, okOr } from '../src/lib/ui/initial';

test('initial page data: data / error of a server-read result; fresh only when every read succeeded', () => {
  assert.deepEqual(okOr({ success: true, data: [1] }, []), [1]);
  assert.deepEqual(okOr({ success: false, error: 'x' }, []), []);
  assert.equal(okOr(undefined, null), null);
  assert.equal(errOf({ success: false, error: 'Failed to load' }), 'Failed to load');
  assert.equal(errOf({ success: true, data: 1 }), '');
  assert.equal(errOf(undefined), '');
  assert.equal(isFresh(undefined), false); // no server data: the screen loads by itself
  assert.equal(isFresh({ success: true, data: 1 }), true);
  assert.equal(isFresh({ success: false, error: 'x' }), false); // failed read: the screen retries
  assert.equal(isFresh({ date: '2026-12-09', a: { success: true, data: 1 }, b: { success: true, data: 2 } }), true);
  assert.equal(isFresh({ date: '2026-12-09', a: { success: true, data: 1 }, b: { success: false, error: 'x' } }), false);
});
