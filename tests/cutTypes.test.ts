import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CUT_GROUPS, CUT_TYPES, cutTypeSvg } from '../src/lib/fabdrawing/cutTypes';

test('cut names and keys are unique, every group has cuts', () => {
  assert.equal(CUT_TYPES.length, 36);
  assert.equal(new Set(CUT_TYPES.map((t) => t.key)).size, CUT_TYPES.length);
  assert.equal(new Set(CUT_TYPES.map((t) => t.name.toLowerCase())).size, CUT_TYPES.length);
  for (const g of CUT_GROUPS) assert.ok(CUT_TYPES.some((t) => t.group === g), g);
});

test('every cut has a complete picture', () => {
  for (const t of CUT_TYPES) {
    const svg = cutTypeSvg(t);
    assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), t.key);
    assert.ok(!/NaN|Infinity|undefined/.test(svg), t.key);
  }
});
