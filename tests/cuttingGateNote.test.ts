import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cuttingGateNote } from '../src/lib/planning/cuttingGateNote';

test('an unconfirmed drawing is a note on the cutting entry, never a refusal (Puja 25-12-2026)', () => {
  assert.match(cuttingGateNote(['PO X: drawing D-1 Rev 0 is draft.'], ' checked by Satya '), /D-1.*Not blocking.*reason: checked by Satya$/);
  for (const f of ['entries', 'autoEntry', 'dailyEntry']) assert.doesNotMatch(readFileSync(`src/modules/production/server/${f}.ts`, 'utf8'), /Cutting (is )?held/);
});

test('dispatch / invoice hold 7.1 is skipped where no QAP is required', () => {
  const s = readFileSync('src/modules/qap/server/guard.ts', 'utf8');
  const body = s.slice(s.indexOf('export async function assertDispatchCleared'), s.indexOf('export async function assertGalvReleased'));
  assert.ok(body.indexOf('qapNotRequiredReason') > 0 && body.indexOf('qapNotRequiredReason') < body.indexOf('assertReleased('));
});
