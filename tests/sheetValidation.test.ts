import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sheetGroups, sheetMarksToValidate, toValidateSummary, type SheetRowIn } from '../src/lib/drawingValidation/sheet';

// Sheet-wise drawing validation (Puja 06-12-2026).
const row = (mark: string, sheetKey: string | null, extra: Partial<SheetRowIn> = {}): SheetRowIn => ({ mark, open: true, sheetKey, sheetLabel: sheetKey ? `D-${sheetKey}` : null, sheetUrl: null, hasPartDrawing: true, mismatch: [], ...extra });

test('a sheet validates in one click for its matching marks; non-matching marks are exceptions', () => {
  const g = sheetGroups([
    row('A1', 'F1'), row('A2', 'F1'), row('A3', 'F1', { mismatch: ['A3: Length 1200 vs drawing 1210'] }),
    row('A4', 'F1', { open: false }), row('B1', 'F2', { hasPartDrawing: false }), row('C1', null),
  ]);
  const f1 = g.find((x) => x.key === 'F1')!;
  assert.deepEqual(f1.matching, ['A1', 'A2']);
  assert.deepEqual(f1.exceptions, [{ mark: 'A3', reasons: ['A3: Length 1200 vs drawing 1210'] }]);
  assert.equal(f1.done, 1);
  assert.deepEqual(g.find((x) => x.key === 'F2')!.exceptions[0].reasons, ['Part drawing not generated yet']);
  assert.deepEqual(g.find((x) => x.key === '–')!.exceptions[0].reasons, ['No approved sheet mapped']);
});

test('a sheet with nothing open is not listed', () => {
  assert.equal(sheetGroups([row('A1', 'F1', { open: false })]).length, 0);
});

test('one count with the earliest due date', () => {
  const s = toValidateSummary([
    { due: '2026-12-20', groups: sheetGroups([row('A1', 'F1'), row('A2', 'F1', { mismatch: ['x'] })]) },
    { due: '2026-12-10', groups: sheetGroups([row('B1', 'F9')]) },
    { due: '2026-12-01', groups: [] },
  ]);
  assert.deepEqual(s, { marks: 3, sheets: 2, ready: 2, due: '2026-12-10', orders: 2, notMapped: 0 });
});

test('Fix 24: not-mapped marks join the count line and its earliest due', () => {
  const s = toValidateSummary([{ due: '2026-12-20', groups: sheetGroups([row('A1', 'F1')]) }], [
    { due: '2026-12-05', marks: 2 },
    { due: '2026-12-01', marks: 0 },
  ]);
  assert.equal(s.marks, 1);
  assert.equal(s.notMapped, 2);
  assert.equal(s.due, '2026-12-05');
});

test('Fix 24: validate whole sheet leaves out the ticked exceptions and never the non-matching marks', () => {
  const [g] = sheetGroups([row('A1', 'F1'), row('A2', 'F1'), row('A3', 'F1'), row('A4', 'F1', { mismatch: ['x'] })]);
  assert.deepEqual(sheetMarksToValidate(g, ['a2']), { validate: ['A1', 'A3'], leftOut: ['A2'], exceptions: ['A4'] });
  assert.deepEqual(sheetMarksToValidate(g).validate, ['A1', 'A2', 'A3']);
  assert.deepEqual(sheetMarksToValidate(g, ['A1', 'A2', 'A3']).validate, []);
});
