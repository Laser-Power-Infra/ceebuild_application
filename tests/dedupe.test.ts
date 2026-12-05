import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normNo, repeatSince, REPEAT_WINDOW_MIN } from '../src/lib/dedupe';

test('business numbers compare without case / spaces / punctuation', () => {
  assert.equal(normNo('CB/165/2026'), normNo('cb-165-2026'));
  assert.equal(normNo(' GC 0042 '), 'GC0042');
  assert.equal(normNo(null), '');
});

test('repeat window', () => {
  const now = Date.parse('2026-12-05T10:00:00Z');
  assert.equal(repeatSince(now).getTime(), now - REPEAT_WINDOW_MIN * 60_000);
});
