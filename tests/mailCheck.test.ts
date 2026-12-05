import { test } from 'node:test';
import assert from 'node:assert/strict';

test('auto hold release: MC done + drawing approved, only for a drawing / MC / mail hold', async () => {
  const { autoReleaseHold } = await import('../src/lib/orders/mailCheck');
  const base = { onHold: true, holdReason: 'Drawing / BOM confirmation pending (per PO / mail).', mc: 'DONE', drawing: 'DONE', drawingStatus: null };
  assert.equal(autoReleaseHold(base), true);
  assert.equal(autoReleaseHold({ ...base, drawing: 'PENDING', drawingStatus: 'APPROVED' }), true);
  assert.equal(autoReleaseHold({ ...base, holdReason: 'Pending at the latest mail: MC (KESCo).' }), true);
  assert.equal(autoReleaseHold({ ...base, mc: 'PENDING' }), false);
  assert.equal(autoReleaseHold({ ...base, drawing: 'PENDING' }), false);
  assert.equal(autoReleaseHold({ ...base, holdReason: 'Advance payment not received' }), false);
  assert.equal(autoReleaseHold({ ...base, onHold: false }), false);
});
