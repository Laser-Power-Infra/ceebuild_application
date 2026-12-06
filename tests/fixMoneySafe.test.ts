import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moneySafeFix, stripMoney, type FixModel } from '../src/lib/fix/core';

test('factory roles see no ₹ / rates on the Fix screen', () => {
  const m: FixModel = {
    listKey: 'vsize', rowKey: 'tp:1', title: 't', owner: 'Stores', back: '/x',
    whatsWrong: 'Vendor PAID in Tally (payment 12 01-12-2026 ₹1,20,500) but not booked',
    facts: [{ label: 'Quantity', value: '4,980 kg' }, { label: 'Value', value: '₹2,48,000' }, { label: 'Tally qty / rate', value: '4.98 MT @ 49800' }],
    suggestions: [{ choice: 'x', title: 'Link Rs. 5,000', detail: '1,000 kg', ruleOk: true, ruleNote: null, score: 1 }],
    creates: [], copies: [{ register: 'invoice', entryId: 1, label: 'inv' }],
  };
  const s = moneySafeFix(m);
  assert.deepEqual(s.facts.map((f) => f.label), ['Quantity']);
  assert.doesNotMatch(s.whatsWrong, /1,20,500/);
  assert.equal(s.suggestions[0].title, 'Link ₹ –');
  assert.equal(s.copies, undefined);
  assert.equal(stripMoney('4,980 kg'), '4,980 kg');
});
