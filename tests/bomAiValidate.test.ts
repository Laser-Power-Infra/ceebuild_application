import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiValidateDecision } from '../src/lib/bom/aiValidate';

const base = { openRows: 0, checksFailed: 0, drawings: 2, drawingsRead: 2, diffs: 0, compared: 12 };

test('AI validates only when rules are clear, every approved drawing is read and nothing differs', () => {
  assert.equal(aiValidateDecision(base).status, 'VALIDATED');
  assert.equal(aiValidateDecision({ ...base, openRows: 1 }).status, 'RULES_OPEN');
  assert.equal(aiValidateDecision({ ...base, checksFailed: 1 }).status, 'RULES_OPEN');
  assert.equal(aiValidateDecision({ ...base, drawings: 0, drawingsRead: 0 }).status, 'NO_DRAWING');
  assert.equal(aiValidateDecision({ ...base, drawingsRead: 1 }).status, 'PENDING_DRAWING');
  assert.equal(aiValidateDecision({ ...base, diffs: 3 }).status, 'DIFFERS');
  assert.equal(aiValidateDecision({ ...base, compared: 0 }).status, 'DIFFERS');
});
