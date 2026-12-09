import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJobInput } from '../src/lib/maintenance/jobInput';

test('empty input = none', () => {
  assert.deepEqual(parseJobInput('  '), { value: null, error: null });
});

test('JSON object when the text starts with {', () => {
  assert.deepEqual(parseJobInput('{"flat75x6Pcs": 197, "m1m2Pcs": {"M1": 20}}').value, { flat75x6Pcs: 197, m1m2Pcs: { M1: 20 } });
  assert.match(parseJobInput('{bad').error ?? '', /not valid JSON/);
  assert.match(parseJobInput('{"a":1').error ?? '', /not valid JSON/);
});

test('key=value; numbers, booleans, dotted keys', () => {
  assert.deepEqual(parseJobInput('date=2026-12-09; M1=20; M2=8\nismcAlreadyEntered=false; m1m2Pcs.M1: 4').value, { date: '2026-12-09', M1: 20, M2: 8, ismcAlreadyEntered: false, m1m2Pcs: { M1: 4 } });
  assert.match(parseJobInput('M1=20; oops').error ?? '', /oops/);
});
