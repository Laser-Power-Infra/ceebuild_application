import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawingFollowupText } from '../src/lib/factory/drawingFollowupText';

test('lists marks by order, tags Arpan, nothing = null', () => {
  assert.equal(drawingFollowupText([], '21-12-2026', '919800000000'), null);
  const t = drawingFollowupText([{ client: 'LCC Engineering', po: '42008150', marks: ['4P-9', '4P-15', 'LA-4', '4P-9'] }], '21-12-2026', '919800000000')!;
  assert.match(t, /^@919800000000 /);
  assert.match(t, /1\. LCC Engineering – PO 42008150: 4P-9, 4P-15, LA-4 \(3\)/);
});
