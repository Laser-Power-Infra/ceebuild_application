import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoApproveCheck, markKey, type AutoCtx, type AutoLine } from '../src/lib/drawingmap/autoApprove';

const line: AutoLine = { markNo: 'SC-1', sectionKey: 'ISA50X50X6', lengthMm: 1000, totalQty: 10, totalWtKg: 45, blocking: false, approvedNo: 'EPC-01', validationState: 'PENDING' };
const ctx: AutoCtx = { section: { kgPerM: 4.5, locked: true }, tolPct: 3, sameMarkCount: 1, poNumber: 'PO/123' };

test('indent auto-approve: all four rules pass', () => {
  const r = autoApproveCheck(line, ctx);
  assert.ok(r.ok);
  assert.equal(r.diffPct, 0);
});

test('weight outside ± tolerance, unlocked kg/m or missing tolerance is held', () => {
  assert.ok(autoApproveCheck({ ...line, totalWtKg: 46.3 }, ctx).ok); // +2.9 %
  const r = autoApproveCheck({ ...line, totalWtKg: 47 }, ctx);
  assert.ok(!r.ok && /Weight \+4.44%/.test(r.reasons[0]));
  assert.ok(!autoApproveCheck(line, { ...ctx, section: { kgPerM: 4.5, locked: false } }).ok);
  assert.ok(!autoApproveCheck(line, { ...ctx, tolPct: null }).ok);
  assert.ok(!autoApproveCheck(line, { ...ctx, section: null }).ok);
});

test('drawing flag, no approved drawing, duplicate mark, no PO, re-check are held', () => {
  assert.ok(!autoApproveCheck({ ...line, blocking: true }, ctx).ok);
  assert.ok(!autoApproveCheck({ ...line, approvedNo: null }, ctx).ok);
  assert.ok(!autoApproveCheck(line, { ...ctx, sameMarkCount: 2 }).ok);
  assert.ok(!autoApproveCheck(line, { ...ctx, poNumber: ' ' }).ok);
  assert.ok(!autoApproveCheck({ ...line, validationState: 'RECHECK' }, ctx).ok);
  assert.equal(markKey(' sc- 1'), 'SC-1');
});
