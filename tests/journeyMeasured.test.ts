import test from 'node:test';
import assert from 'node:assert/strict';
import { measuredSteps } from '../src/lib/ui/journey';

test('order journey: factory steps follow the kg, not the status', () => {
  const st = (label: string, doneKg: number, stockKg?: number) => ({ label, doneKg, stockKg });
  const m = measuredSteps([st('Material inward', 500, 100), st('Cutting', 200), st('Marking / numbering', 0), st('Galvanising', 0), st('Inspection', 0)], 1000);
  assert.deepEqual(m, { 3: 60, 4: 10, 5: 0, 6: 0 });
  assert.equal(measuredSteps([], 0), null);
});
